import assert from "node:assert/strict";
import { test } from "node:test";

test("Vercel entry exports a request handler even when misconfigured", async () => {
  for (const name of ["PAY_TO", "NETWORK", "PRICE", "PRICE_XRP"]) delete process.env[name];
  const { default: app } = await import("../src/index.js");
  assert.equal(typeof app, "function");

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/text-stats`);
  server.close();
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, "invalid_configuration");
});
