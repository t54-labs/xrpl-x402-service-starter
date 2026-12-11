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
  assert.deepEqual(config.options, [
    {
      asset: "RLUSD",
      price: "0.05",
      amount: "0.05",
      assetCode: "524C555344000000000000000000000000000000",
      issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
    },
  ]);
  assert.equal(config.facilitatorUrl, "https://xrpl-facilitator-mainnet.t54.ai");
  assert.equal(config.sourceTag, T54_SOURCE_TAG);
  assert.equal(config.rpcUrl, "https://xrplcluster.com/");
});

test("testnet uses the testnet facilitator and RLUSD issuer", () => {
  const config = loadConfig({ ...BASE, NETWORK: "testnet" });
  assert.equal(config.caip2, "xrpl:1");
  assert.equal(config.facilitatorUrl, "https://xrpl-facilitator-testnet.t54.ai");
  assert.equal(config.options[0].issuer, "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV");
  assert.equal(config.rpcUrl, "https://s.altnet.rippletest.net:51234/");
});

test("XRP price is converted to drops", () => {
  const config = loadConfig({ ...BASE, PRICE: "", PRICE_XRP: "0.25" });
  assert.deepEqual(config.options, [{ asset: "XRP", price: "0.25", amount: "250000", assetCode: "XRP" }]);
});

test("both prices accept both currencies, RLUSD first", () => {
  const { options } = loadConfig({ ...BASE, PRICE_XRP: "0.25" });
  assert.deepEqual(options.map((o) => [o.asset, o.amount]), [["RLUSD", "0.05"], ["XRP", "250000"]]);
});

test("a bad price names its own variable, and the good one does not hide it", () => {
  assert.deepEqual(problemsFor({ ...BASE, PRICE_XRP: "free" }).map((p) => p.split(" ")[0]), ["PRICE_XRP"]);
  assert.deepEqual(problemsFor({ ...BASE, PRICE: "5", PRICE_XRP: "0" }).map((p) => p.split(" ")[0]), ["PRICE", "PRICE_XRP"]);
});

test("missing variables are all reported at once", () => {
  const problems = problemsFor({});
  assert.equal(problems.length, 3);
  assert.match(problems[0], /PAY_TO is required/);
  assert.match(problems[1], /NETWORK is required/);
  assert.match(problems[2], /PRICE or PRICE_XRP is required/);
});

test("rejects invalid addresses and secret seeds in PAY_TO", () => {
  assert.match(problemsFor({ ...BASE, PAY_TO: "rNotAnAddress" })[0], /not a valid XRPL classic address/);
  assert.match(problemsFor({ ...BASE, PAY_TO: `s${"X".repeat(28)}` })[0], /secret seed/);
});

test("rejects an unknown NETWORK and the retired ASSET", () => {
  assert.match(problemsFor({ ...BASE, NETWORK: "devnet" })[0], /NETWORK must be/);
  assert.match(problemsFor({ ...BASE, ASSET: "XRP" })[0], /ASSET is no longer used/);
});

test("FACILITATOR_URL must be https except on localhost", () => {
  assert.match(problemsFor({ ...BASE, FACILITATOR_URL: "http://facilitator.example" })[0], /must use https/);
  assert.match(problemsFor({ ...BASE, FACILITATOR_URL: "not a url" })[0], /not a valid URL/);
  assert.equal(loadConfig({ ...BASE, FACILITATOR_URL: "http://localhost:8011/" }).facilitatorUrl, "http://localhost:8011");
});

test("XRPL_RPC_URL overrides the ledger server", () => {
  assert.equal(loadConfig({ ...BASE, XRPL_RPC_URL: "https://rpc.example/" }).rpcUrl, "https://rpc.example");
  assert.match(problemsFor({ ...BASE, XRPL_RPC_URL: "http://rpc.example" })[0], /XRPL_RPC_URL must use https/);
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
