import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

test("Vercel runs the entry as an Express function, not as static files", async () => {
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  assert.equal(JSON.parse(await read("vercel.json")).framework, "express");
  // Vercel's own rule: the entry file itself must import express.
  assert.match(await read("src/index.js"), /(?:from|require|import)\s*(?:\(\s*)?["']express["']/);
});
