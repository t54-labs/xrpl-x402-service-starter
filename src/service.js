import express from "express";
import { FacilitatorClient } from "x402-xrpl";
import { requirePayment } from "x402-xrpl/express";
import { createInvoiceIdFactory, createStatelessInvoiceStore } from "./invoices.js";
import { createLedgerClient, createReplayGuardedFacilitator } from "./replayGuard.js";
import { MAX_TEXT_LENGTH, textStats } from "./textStats.js";

/** The paid route. List this URL on the XRPL AI Hub. */
export const PAID_PATH = "/api/text-stats";

/** How long a quote stays payable, in seconds. Also the invoice lifetime. */
export const QUOTE_TTL_SECONDS = 600;

/**
 * The payment requirements the SDK quotes for one invoice. The stateless
 * invoice store rebuilds them from this on whichever instance the paid retry
 * reaches; a test pins it to what the SDK actually sends in the 402.
 */
export function quoteFor(config, invoiceId) {
  return config.options.map((option) => ({
    scheme: "exact",
    network: config.caip2,
    amount: option.amount,
    asset: option.assetCode,
    payTo: config.payTo,
    maxTimeoutSeconds: QUOTE_TTL_SECONDS,
    extra: {
      ...(option.issuer ? { issuer: option.issuer } : {}),
      sourceTag: config.sourceTag,
      invoiceId,
    },
  }));
}

/**
 * Reads the optional `text` input from the query string (GET) or JSON body (POST).
 * Runs before the payment gate, so a buyer is never charged for input the
 * handler would reject. A request without `text` still gets the 402: the Hub
 * probes the URL with a plain GET.
 */
function readTextInput(req, res, next) {
  const raw = req.method === "POST" ? req.body?.text : req.query.text;
  if (raw !== undefined && typeof raw !== "string") {
    res.status(400).json({ error: "invalid_input", message: "`text` must be a string" });
    return;
  }
  if (raw !== undefined && raw.length > MAX_TEXT_LENGTH) {
    res.status(400).json({ error: "invalid_input", message: `\`text\` is longer than ${MAX_TEXT_LENGTH} characters` });
    return;
  }
  res.locals.text = raw ?? "";
  next();
}

/**
 * Builds the Express app. Instances share no state: any instance can accept
 * the paid retry for a 402 another instance issued.
 * `facilitator`, `ledger` and `now` are injectable for tests.
 */
export function createApp({ config, facilitator, ledger, now = () => Date.now() } = {}) {
  const guardedFacilitator = createReplayGuardedFacilitator({
    facilitator: facilitator ?? new FacilitatorClient({ baseUrl: config.facilitatorUrl }),
    ledger: ledger ?? createLedgerClient({ rpcUrl: config.rpcUrl }),
    ttlSeconds: QUOTE_TTL_SECONDS,
    now,
  });
  const invoiceStore = createStatelessInvoiceStore({
    quoteFor: (invoiceId) => quoteFor(config, invoiceId),
    ttlSeconds: QUOTE_TTL_SECONDS,
    now,
  });

  const app = express();
  app.disable("x-powered-by");
  // Behind Vercel or another proxy: use X-Forwarded-Proto so quotes name https URLs.
  app.set("trust proxy", true);
  app.use(express.json({ limit: "100kb" }));

  const paymentGate = requirePayment({
    // `price` is required by the SDK; `paymentOptions` is what the 402 quotes. The issuer
    // belongs to the RLUSD option only: set at the top level, the SDK would add it to XRP too.
    price: config.options[0].amount,
    paymentOptions: config.options.map(({ assetCode, amount, issuer }) => ({ asset: assetCode, amount, issuer })),
    payToAddress: config.payTo,
    network: config.caip2,
    facilitator: guardedFacilitator,
    sourceTag: config.sourceTag,
    maxTimeoutSeconds: QUOTE_TTL_SECONDS,
    invoiceStore,
    invoiceTtlSeconds: QUOTE_TTL_SECONDS,
    invoiceIdFactory: createInvoiceIdFactory({ ttlSeconds: QUOTE_TTL_SECONDS, now }),
    description: "Text statistics: words, sentences, reading time and top words",
    mimeType: "application/json",
  });

  const paidHandler = (_req, res) => {
    const settlement = res.locals.x402?.settlement;
    const paid = res.locals.x402?.paymentRequirements;
    const option = config.options.find((o) => o.assetCode === paid?.asset);
    res.json({
      result: textStats(res.locals.text),
      payment: {
        transaction: settlement?.transaction ?? null,
        network: settlement?.network ?? config.caip2,
        payer: res.locals.x402?.payer ?? null,
        amount: option?.price ?? null,
        asset: option?.asset ?? null,
      },
    });
  };

  app.get(PAID_PATH, readTextInput, paymentGate, paidHandler);
  app.post(PAID_PATH, readTextInput, paymentGate, paidHandler);

  // Free routes.
  app.get("/", (_req, res) => {
    res.json({
      name: "xrpl-x402-service-starter",
      paidEndpoint: PAID_PATH,
      usage: `GET ${PAID_PATH}?text=... or POST ${PAID_PATH} with {"text": "..."}`,
      network: config.caip2,
      prices: config.options.map(({ price, asset }) => ({ amount: price, asset })),
      payTo: config.payTo,
    });
  });
  app.get("/health", (_req, res) => res.json({ ok: true }));

  app.use((_req, res) => res.status(404).json({ error: "not_found" }));
  // Malformed JSON bodies and other request errors.
  app.use((err, _req, res, _next) => {
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "internal_error" : "bad_request" });
  });

  return app;
}

/**
 * Served instead of the real app when the configuration is invalid, so a
 * deployment shows what to fix rather than a bare crash.
 */
export function createMisconfiguredApp(problems) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res) => {
    res.status(500).json({
      error: "invalid_configuration",
      problems,
      fix: "Set the environment variables listed in .env.example, then redeploy",
    });
  });
  return app;
}
