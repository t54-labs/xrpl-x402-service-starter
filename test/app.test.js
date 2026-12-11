import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, test } from "node:test";
import { loadConfig } from "../src/config.js";
import { transactionHash } from "../src/replayGuard.js";
import { createApp, createMisconfiguredApp, PAID_PATH, QUOTE_TTL_SECONDS, quoteFor } from "../src/service.js";

const ADDRESS = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const PAYER = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";
const config = loadConfig({ PAY_TO: ADDRESS, NETWORK: "mainnet", PRICE: "0.05", PRICE_XRP: "0.25" });

/**
 * A fake XRP Ledger plus a fake facilitator that behaves like the hosted one:
 * settle() is idempotent per payment (a replayed blob "succeeds" again) and
 * puts the transaction on the shared ledger.
 */
function fakeNetwork() {
  const ledger = new Set();
  const calls = [];
  let failNextSettleAfterLanding = false;
  return {
    calls,
    ledgerClient: { knowsTransaction: async (hash) => ledger.has(hash) },
    loseNextSettleResponse() {
      failNextSettleAfterLanding = true;
    },
    facilitator: {
      async verify(params) {
        calls.push("verify");
        return { isValid: true, payer: PAYER, paymentRequirements: params.paymentRequirements };
      },
      async settle(params) {
        calls.push("settle");
        const payload = JSON.parse(Buffer.from(params.paymentHeader, "base64").toString("utf8"));
        const hash = transactionHash(payload.payload.signedTxBlob);
        ledger.add(hash);
        if (failNextSettleAfterLanding) {
          failNextSettleAfterLanding = false;
          throw new Error("facilitator timeout");
        }
        return { success: true, transaction: hash, network: "xrpl:0", payer: PAYER };
      },
    },
  };
}

const servers = [];
async function startInstance(network, options = {}) {
  const server = createApp({ config, facilitator: network.facilitator, ledger: network.ledgerClient, ...options }).listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
after(() => servers.forEach((s) => s.close()));

const decode = (header) => JSON.parse(Buffer.from(header, "base64").toString("utf8"));

async function quotes(base) {
  const res = await fetch(`${base}${PAID_PATH}`);
  assert.equal(res.status, 402);
  return decode(res.headers.get("payment-required")).accepts;
}
const quote = async (base) => (await quotes(base))[0];

/** What a buyer sends: a (fake) signed transaction bound to the quoted invoice. */
function pay(accepted) {
  const signedTxBlob = randomBytes(64).toString("hex").toUpperCase();
  return Buffer.from(
    JSON.stringify({ x402Version: 2, accepted, payload: { signedTxBlob, invoiceId: accepted.extra.invoiceId } }),
  ).toString("base64");
}

const paidGet = (base, signature, text = "Hello world. Hello again!") =>
  fetch(`${base}${PAID_PATH}?text=${encodeURIComponent(text)}`, { headers: { "payment-signature": signature } });

test("unpaid GET answers 402 with valid XRPL payment requirements", async () => {
  const base = await startInstance(fakeNetwork());
  const res = await fetch(`${base}${PAID_PATH}`);
  assert.equal(res.status, 402);

  const header = res.headers.get("payment-required");
  assert.ok(header, "PAYMENT-REQUIRED header is present");
  const required = decode(header);
  assert.deepEqual(await res.json(), required);

  assert.equal(required.x402Version, 2);
  assert.match(required.resource.url, new RegExp(`${PAID_PATH}$`));
  assert.equal(required.accepts.length, 2);

  const [option, xrp] = required.accepts; // the Hub registers the first one
  assert.equal(option.scheme, "exact");
  assert.equal(option.network, "xrpl:0"); // the Hub requires mainnet first
  assert.equal(option.payTo, ADDRESS);
  assert.equal(option.amount, "0.05");
  assert.match(option.amount, /^\d+(\.\d+)?$/); // the Hub's price parser
  assert.equal(option.asset, "524C555344000000000000000000000000000000");
  assert.equal(option.extra.issuer, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
  assert.equal(option.extra.sourceTag, 804681468);
  assert.match(option.extra.invoiceId, /^[0-9A-F]{32}$/);
  assert.equal(option.maxTimeoutSeconds, QUOTE_TTL_SECONDS);

  assert.equal(xrp.asset, "XRP");
  assert.equal(xrp.amount, "250000"); // drops
  assert.equal(xrp.network, "xrpl:0");
  assert.equal(xrp.payTo, ADDRESS);
  assert.deepEqual(xrp.extra, { sourceTag: 804681468, invoiceId: option.extra.invoiceId }, "XRP has no issuer");

  // Any instance rebuilds exactly this quote from the invoice id alone.
  assert.deepEqual(quoteFor(config, option.extra.invoiceId), [option, xrp]);
});

test("unpaid POST {} also answers 402", async () => {
  const base = await startInstance(fakeNetwork());
  const res = await fetch(`${base}${PAID_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(res.status, 402);
});

test("a paid request gets the JSON result", async () => {
  const network = fakeNetwork();
  const base = await startInstance(network);
  const res = await paidGet(base, pay(await quote(base)));
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("payment-response"));
  const body = await res.json();
  assert.equal(body.result.words, 4);
  assert.equal(body.result.sentences, 2);
  assert.deepEqual(body.result.topWords[0], { word: "hello", count: 2 });
  assert.equal(body.payment.network, "xrpl:0");
  assert.equal(body.payment.payer, PAYER);
  assert.deepEqual([body.payment.amount, body.payment.asset], ["0.05", "RLUSD"]);
  assert.deepEqual(network.calls, ["verify", "settle"]);
});

test("the buyer may pay in XRP, also on another instance", async () => {
  const network = fakeNetwork();
  const instanceA = await startInstance(network);
  const instanceB = await startInstance(network);
  const [, xrp] = await quotes(instanceA);
  const res = await paidGet(instanceB, pay(xrp));
  assert.equal(res.status, 200);
  const { payment } = await res.json();
  assert.deepEqual([payment.amount, payment.asset], ["0.25", "XRP"]);
});

test("one currency cannot be paid at the other's terms", async () => {
  const network = fakeNetwork();
  const base = await startInstance(network);
  const [rlusd, xrp] = await quotes(base);
  for (const mixed of [{ ...xrp, amount: rlusd.amount }, { ...rlusd, asset: xrp.asset }, { ...rlusd, amount: "0.01" }]) {
    const res = await paidGet(base, pay(mixed));
    assert.equal(res.status, 402);
    assert.equal((await res.json()).error, "payment_requirements_mismatch");
  }
  assert.equal(network.calls.length, 0);
});

test("with one price set, only that currency is quoted", async () => {
  for (const [env, asset] of [[{ PRICE: "0.05" }, config.options[0].assetCode], [{ PRICE_XRP: "0.25" }, "XRP"]]) {
    const single = loadConfig({ PAY_TO: ADDRESS, NETWORK: "mainnet", ...env });
    const accepts = await quotes(await startInstance(fakeNetwork(), { config: single }));
    assert.deepEqual(accepts.map((a) => a.asset), [asset]);
    assert.deepEqual(quoteFor(single, accepts[0].extra.invoiceId), accepts);
  }
});

test("two instances: the paid retry reaches a fresh instance and succeeds", async () => {
  const network = fakeNetwork();
  const instanceA = await startInstance(network);
  const instanceB = await startInstance(network);

  const accepted = await quote(instanceA); // the 402 comes from A
  const res = await paidGet(instanceB, pay(accepted)); // the payment lands on B
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.words, 4);
});

test("replays are refused on every instance, and nothing is settled again", async () => {
  const network = fakeNetwork();
  const instanceA = await startInstance(network);
  const instanceB = await startInstance(network);
  const instanceC = await startInstance(network); // has never seen anything

  const signature = pay(await quote(instanceA));
  assert.equal((await paidGet(instanceB, signature)).status, 200);
  network.calls.length = 0;

  for (const base of [instanceB, instanceA, instanceC]) {
    const replay = await paidGet(base, signature);
    assert.notEqual(replay.status, 200, `replay on ${base} must not be delivered`);
    assert.equal(replay.status === 402 || replay.status === 400, true);
  }
  assert.equal(network.calls.includes("settle"), false, "the facilitator is never asked to settle a replay");
});

test("a retry after a lost settle response is delivered once, on the instance that tried", async () => {
  const network = fakeNetwork();
  const instanceA = await startInstance(network);
  const instanceB = await startInstance(network);
  const signature = pay(await quote(instanceA));

  network.loseNextSettleResponse(); // the payment lands, but A never hears back
  const first = await paidGet(instanceA, signature);
  assert.equal(first.status, 502);

  assert.notEqual((await paidGet(instanceB, signature)).status, 200, "another instance cannot tell it from a replay");
  assert.equal((await paidGet(instanceA, signature)).status, 200, "A settles again and delivers");
  assert.notEqual((await paidGet(instanceA, signature)).status, 200, "but only once");
});

test("expired and malformed invoices are refused", async () => {
  const network = fakeNetwork();
  let clock = Date.now();
  const base = await startInstance(network, { now: () => clock });
  const accepted = await quote(base);

  clock += (QUOTE_TTL_SECONDS + 1) * 1000;
  assert.equal((await paidGet(base, pay(accepted))).status, 400);

  const forged = { ...accepted, extra: { ...accepted.extra, invoiceId: "NOT-AN-INVOICE" } };
  assert.equal((await paidGet(base, pay(forged))).status, 400);

  const farFuture = (Math.floor(clock / 1000) + 365 * 24 * 3600).toString(16).toUpperCase();
  const longLived = { ...accepted, extra: { ...accepted.extra, invoiceId: "A".repeat(24) + farFuture } };
  assert.equal((await paidGet(base, pay(longLived))).status, 400);
  assert.equal(network.calls.length, 0);
});

test("if the ledger cannot be read, nothing is settled", async () => {
  const network = fakeNetwork();
  const base = await startInstance(network, {
    ledger: {
      knowsTransaction: async () => {
        throw new Error("rpc down");
      },
    },
  });
  const res = await paidGet(base, pay(await quote(base)));
  assert.equal(res.status, 402);
  assert.match((await res.json()).error, /ledger_unavailable/);
  assert.deepEqual(network.calls, ["verify"]);
});

test("invalid input is refused before the payment gate", async () => {
  const base = await startInstance(fakeNetwork());
  const post = (body) =>
    fetch(`${base}${PAID_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal((await post(JSON.stringify({ text: "a".repeat(20_001) }))).status, 400);
  assert.equal((await post(JSON.stringify({ text: 42 }))).status, 400);
  assert.equal((await post("{")).status, 400);
  assert.equal((await fetch(`${base}${PAID_PATH}?text=a&text=b`)).status, 400);
});

test("free routes are not gated", async () => {
  const base = await startInstance(fakeNetwork());
  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  const about = await index.json();
  assert.equal(about.paidEndpoint, PAID_PATH);
  assert.deepEqual(about.prices, [{ amount: "0.05", asset: "RLUSD" }, { amount: "0.25", asset: "XRP" }]);
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test("a misconfigured deployment explains what to fix", async () => {
  const bad = createMisconfiguredApp(["PAY_TO is required"]).listen(0);
  await new Promise((resolve) => bad.once("listening", resolve));
  const res = await fetch(`http://127.0.0.1:${bad.address().port}${PAID_PATH}`);
  bad.close();
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error, "invalid_configuration");
  assert.deepEqual(body.problems, ["PAY_TO is required"]);
});
