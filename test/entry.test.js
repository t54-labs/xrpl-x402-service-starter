import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";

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

test("the entry loads where require() of an ES module is refused, as on Vercel", async () => {
  const entry = new URL("../src/index.js", import.meta.url).href;
  // Fails with ERR_REQUIRE_ESM if a dependency needs it. `overrides` in package.json keeps
  // @xrplf/isomorphic at 1.0.1 for this reason: 1.0.2 requires an ESM-only @noble/hashes.
  await promisify(execFile)(process.execPath, [
    "--no-experimental-require-module",
    "--input-type=module",
    "--eval",
    `await import(${JSON.stringify(entry)}); process.exit(0);`,
  ]);
});
