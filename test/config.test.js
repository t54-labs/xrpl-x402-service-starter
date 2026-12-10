import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrice, ConfigError, loadConfig, T54_SOURCE_TAG } from "../src/config.js";

// The XRPL genesis account: a well-known public address used only as test data.
const ADDRESS = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const BASE = { PAY_TO: ADDRESS, NETWORK: "mainnet", PRICE: "0.05" };

function problemsFor(env) {
  try {
    loadConfig(env);
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    return err.problems;
  }
  assert.fail("expected a ConfigError");
}

test("valid mainnet RLUSD config", () => {
  const config = loadConfig(BASE);
  assert.equal(config.payTo, ADDRESS);
  assert.equal(config.caip2, "xrpl:0");
  assert.equal(config.asset, "RLUSD");
  assert.equal(config.amount, "0.05");
  assert.equal(config.assetCode, "524C555344000000000000000000000000000000");
  assert.equal(config.issuer, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
  assert.equal(config.facilitatorUrl, "https://xrpl-facilitator-mainnet.t54.ai");
  assert.equal(config.sourceTag, T54_SOURCE_TAG);
  assert.deepEqual(config.invoiceStore, { kind: "memory" });
});

test("testnet uses the testnet facilitator and RLUSD issuer", () => {
  const config = loadConfig({ ...BASE, NETWORK: "testnet" });
  assert.equal(config.caip2, "xrpl:1");
  assert.equal(config.facilitatorUrl, "https://xrpl-facilitator-testnet.t54.ai");
  assert.equal(config.issuer, "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV");
});

test("XRP price is converted to drops", () => {
  const config = loadConfig({ ...BASE, ASSET: "xrp", PRICE: "0.25" });
  assert.equal(config.asset, "XRP");
  assert.equal(config.assetCode, "XRP");
  assert.equal(config.amount, "250000");
  assert.equal(config.issuer, undefined);
});

test("missing variables are all reported at once", () => {
  const problems = problemsFor({});
  assert.equal(problems.length, 3);
  assert.match(problems[0], /PAY_TO is required/);
  assert.match(problems[1], /NETWORK is required/);
  assert.match(problems[2], /PRICE is required/);
});

test("rejects invalid addresses and secret seeds in PAY_TO", () => {
  assert.match(problemsFor({ ...BASE, PAY_TO: "rNotAnAddress" })[0], /not a valid XRPL classic address/);
  assert.match(problemsFor({ ...BASE, PAY_TO: `s${"X".repeat(28)}` })[0], /secret seed/);
});

test("rejects unknown NETWORK and ASSET", () => {
  assert.match(problemsFor({ ...BASE, NETWORK: "devnet" })[0], /NETWORK must be/);
  assert.match(problemsFor({ ...BASE, ASSET: "USDC" })[0], /ASSET must be/);
});

test("FACILITATOR_URL must be https except on localhost", () => {
  assert.match(problemsFor({ ...BASE, FACILITATOR_URL: "http://facilitator.example" })[0], /must use https/);
  assert.match(problemsFor({ ...BASE, FACILITATOR_URL: "not a url" })[0], /not a valid URL/);
  assert.equal(loadConfig({ ...BASE, FACILITATOR_URL: "http://localhost:8011/" }).facilitatorUrl, "http://localhost:8011");
});

test("Redis store needs both URL and token", () => {
  assert.match(problemsFor({ ...BASE, KV_REST_API_URL: "https://kv.example" })[0], /both KV_REST_API_URL/);
  const config = loadConfig({ ...BASE, KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "t" });
  assert.deepEqual(config.invoiceStore, { kind: "redis", url: "https://kv.example", token: "t" });
});

test("RLUSD price range guard: $0.01 to $1", () => {
  for (const ok of ["0.01", "0.05", "0.5", "1", "1.0", "0.010000"]) {
    assert.equal(checkPrice(ok, "RLUSD").error, undefined, ok);
  }
  for (const bad of ["0.009", "0.009999", "1.000001", "2", "0", "100"]) {
    assert.match(checkPrice(bad, "RLUSD").error, /between 0.01 and 1 RLUSD/, bad);
  }
  assert.equal(checkPrice("0.050", "RLUSD").display, "0.05");
});

test("price format guard", () => {
  for (const bad of ["", "abc", "-0.05", "+0.05", ".05", "0.05.1", "1e-2", "0.0000001", " 0.05"]) {
    assert.match(checkPrice(bad, "RLUSD").error, /plain decimal/, JSON.stringify(bad));
  }
  assert.match(checkPrice("0", "XRP").error, /greater than 0/);
  assert.equal(checkPrice("0.000001", "XRP").micro, 1n);
});
