import assert from "node:assert/strict";
import { test } from "node:test";
import { createRedisInvoiceStore } from "../src/invoiceStore.js";

test("Redis REST store sends SET/GET/DEL with the bearer token", async () => {
  const data = new Map();
  const sent = [];
  const fetchImpl = async (url, init) => {
    const args = JSON.parse(init.body);
    sent.push({ url, auth: init.headers.authorization, args });
    const [cmd, key, value] = args;
    let result = null;
    if (cmd === "SET") result = (data.set(key, value), "OK");
    if (cmd === "GET") result = data.get(key) ?? null;
    if (cmd === "DEL") result = data.delete(key) ? 1 : 0;
    return new Response(JSON.stringify({ result }), { status: 200 });
  };

  const store = createRedisInvoiceStore({ url: "https://kv.example", token: "tok", fetchImpl });
  const reqs = [{ scheme: "exact", amount: "0.05" }];
  await store.put("INV1", reqs, { ttlSeconds: 900 });
  assert.deepEqual(await store.get("INV1"), reqs);
  await store.consume("INV1");
  assert.equal(await store.get("INV1"), undefined);

  assert.deepEqual(sent[0].args, ["SET", "x402:invoice:INV1", JSON.stringify(reqs), "EX", "900"]);
  assert.ok(sent.every((s) => s.url === "https://kv.example" && s.auth === "Bearer tok"));
});

test("Redis REST store surfaces errors", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 });
  const store = createRedisInvoiceStore({ url: "https://kv.example", token: "bad", fetchImpl });
  await assert.rejects(store.get("X"), /401.*WRONGPASS/);
});
