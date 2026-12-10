import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp, createMisconfiguredApp, PAID_PATH } from "../src/service.js";
import { loadConfig } from "../src/config.js";

const ADDRESS = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const PAYER = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";
const config = loadConfig({ PAY_TO: ADDRESS, NETWORK: "mainnet", PRICE: "0.05" });

// Stands in for the hosted facilitator: accepts every payment.
const calls = [];
const fakeFacilitator = {
  async verify(params) {
    calls.push(["verify", params]);
    return { isValid: true, payer: PAYER };
  },
  async settle(params) {
    calls.push(["settle", params]);
    return { success: true, transaction: "ABC123", network: "xrpl:0", payer: PAYER };
  },
};

let server;
let base;
before(async () => {
  server = createApp({ config, facilitator: fakeFacilitator }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const decode = (header) => JSON.parse(Buffer.from(header, "base64").toString("utf8"));
const encode = (value) => Buffer.from(JSON.stringify(value), "utf8").toString("base64");

test("unpaid GET answers 402 with valid XRPL payment requirements", async () => {
  const res = await fetch(`${base}${PAID_PATH}`);
  assert.equal(res.status, 402);

  const header = res.headers.get("payment-required");
  assert.ok(header, "PAYMENT-REQUIRED header is present");
  const required = decode(header);
  assert.deepEqual(await res.json(), required);

  assert.equal(required.x402Version, 2);
  assert.match(required.resource.url, new RegExp(`${PAID_PATH}$`));
  assert.equal(required.accepts.length, 1);

  const [option] = required.accepts;
  assert.equal(option.scheme, "exact");
  assert.equal(option.network, "xrpl:0"); // the Hub requires mainnet first
  assert.equal(option.payTo, ADDRESS);
  assert.equal(option.amount, "0.05");
  assert.match(option.amount, /^\d+(\.\d+)?$/); // the Hub's price parser
  assert.equal(option.asset, "524C555344000000000000000000000000000000");
  assert.equal(option.extra.issuer, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
  assert.equal(option.extra.sourceTag, 804681468);
  assert.equal(typeof option.extra.invoiceId, "string");
  assert.ok(option.maxTimeoutSeconds > 0);
});

test("unpaid POST {} also answers 402", async () => {
  const res = await fetch(`${base}${PAID_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(res.status, 402);
});

test("a paid request gets the JSON result", async () => {
  const challenge = decode((await fetch(`${base}${PAID_PATH}?text=x`)).headers.get("payment-required"));
  const [accepted] = challenge.accepts;
  const signature = encode({
    x402Version: 2,
    accepted,
    payload: { signedTxBlob: "00", invoiceId: accepted.extra.invoiceId },
  });

  calls.length = 0;
  const res = await fetch(`${base}${PAID_PATH}?text=${encodeURIComponent("Hello world. Hello again!")}`, {
    headers: { "payment-signature": signature },
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("payment-response"));
  const body = await res.json();
  assert.equal(body.result.words, 4);
  assert.equal(body.result.sentences, 2);
  assert.deepEqual(body.result.topWords[0], { word: "hello", count: 2 });
  assert.deepEqual(body.payment, { transaction: "ABC123", network: "xrpl:0", payer: PAYER });
  assert.deepEqual(calls.map(([name]) => name), ["verify", "settle"]);

  // The invoice is consumed: the same payment cannot be replayed.
  const replay = await fetch(`${base}${PAID_PATH}`, { headers: { "payment-signature": signature } });
  assert.equal(replay.status, 400);
});

test("invalid input is refused before the payment gate", async () => {
  const tooLong = await fetch(`${base}${PAID_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "a".repeat(20_001) }),
  });
  assert.equal(tooLong.status, 400);
  const notString = await fetch(`${base}${PAID_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: 42 }),
  });
  assert.equal(notString.status, 400);
  const repeated = await fetch(`${base}${PAID_PATH}?text=a&text=b`);
  assert.equal(repeated.status, 400);
  const badJson = await fetch(`${base}${PAID_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(badJson.status, 400);
});

test("free routes are not gated", async () => {
  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.equal((await index.json()).paidEndpoint, PAID_PATH);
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
