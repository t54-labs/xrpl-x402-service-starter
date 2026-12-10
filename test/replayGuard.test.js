import assert from "node:assert/strict";
import { test } from "node:test";
import { createLedgerClient, transactionHash } from "../src/replayGuard.js";

test("transactionHash matches the XRPL transaction id", () => {
  // A Payment signed offline by a throwaway key (only the public key and signature are here),
  // and its id as computed by xrpl.js hashes.hashSignedTx.
  const blob =
    "12000022000000002400000001201B0000006461400000000000271068400000000000000C7321ED2ECB0345C29C850C5DB04414A7B6A1111333002E04BF083A544835417A74CE9A74409EEBE8DAB4364C115B53984C43BFC8055DF1BCD992D97F7087DE6669FCF8DDA3B545DA481A8D3CC01CDF0A7CD50DC3C3C528DC1F89C28C040594C9A197E9D8048114BE82C7A6AA48813754E8EA04D7EB258E945C1D688314B5F762798A53D543A014CAF8B297CFF8F2F937E8";
  assert.equal(transactionHash(blob), "F6C6262C0619B6745A8CD80983B99CE3F72F8A309E37EBA11FE848FCCB7D6A93");
  assert.equal(transactionHash("not hex"), null);
  assert.equal(transactionHash(undefined), null);
});

test("ledger client reads tx lookups", async () => {
  const answer = (result) => async () => new Response(JSON.stringify({ result }), { status: 200 });
  const found = createLedgerClient({ rpcUrl: "https://rpc.example", fetchImpl: answer({ status: "success", tx_blob: "12" }) });
  const missing = createLedgerClient({ rpcUrl: "https://rpc.example", fetchImpl: answer({ status: "error", error: "txnNotFound" }) });
  const broken = createLedgerClient({ rpcUrl: "https://rpc.example", fetchImpl: answer({ status: "error", error: "tooBusy" }) });
  assert.equal(await found.knowsTransaction("AB"), true);
  assert.equal(await missing.knowsTransaction("AB"), false);
  await assert.rejects(broken.knowsTransaction("AB"), /tooBusy/);
});
