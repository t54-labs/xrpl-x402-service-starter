import express from "express";
import { requirePayment } from "x402-xrpl/express";
import { createRedisInvoiceStore } from "./invoiceStore.js";
import { MAX_TEXT_LENGTH, textStats } from "./textStats.js";

/** The paid route. List this URL on the XRPL AI Hub. */
export const PAID_PATH = "/api/text-stats";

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
 * Builds the Express app.
 * `facilitator` and `invoiceStore` are injectable for tests; by default the app
 * talks to the configured facilitator and picks the store from the config.
 */
export function createApp({ config, facilitator, invoiceStore } = {}) {
  const store =
    invoiceStore ??
    (config.invoiceStore.kind === "redis" ? createRedisInvoiceStore(config.invoiceStore) : undefined);

  const app = express();
  app.disable("x-powered-by");
  // Behind Vercel or another proxy: use X-Forwarded-Proto so quotes name https URLs.
  app.set("trust proxy", true);
  app.use(express.json({ limit: "100kb" }));

  const paymentGate = requirePayment({
    price: config.amount,
    payToAddress: config.payTo,
    network: config.caip2,
    asset: config.assetCode,
    issuer: config.issuer,
    facilitatorUrl: config.facilitatorUrl,
    facilitator,
    sourceTag: config.sourceTag,
    invoiceStore: store,
    description: "Text statistics: words, sentences, reading time and top words",
    mimeType: "application/json",
  });

  const paidHandler = (_req, res) => {
    const settlement = res.locals.x402?.settlement;
    res.json({
      result: textStats(res.locals.text),
      payment: {
        transaction: settlement?.transaction ?? null,
        network: settlement?.network ?? config.caip2,
        payer: res.locals.x402?.payer ?? null,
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
      price: { amount: config.price, asset: config.asset, network: config.caip2 },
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
