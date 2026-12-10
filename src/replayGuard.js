import { createHash } from "node:crypto";

/**
 * Replay guard: one payment, one delivery, across any number of instances.
 *
 * The hosted facilitator's /settle is idempotent per payment: sending the same
 * signed transaction again returns the same success, so that a buyer whose
 * response was lost can recover. That means the merchant, not the facilitator,
 * must refuse a second delivery for the same payment.
 *
 * Without a shared database, the XRP Ledger is the shared record. A signed
 * Payment has a fixed Sequence and can be applied to the ledger only once.
 * Before settling, the guard looks the transaction up by its hash: if any
 * ledger server already knows it, the payment was used (or is being used) and
 * the request is refused before anything is settled or delivered.
 *
 * The one exception is a retry on the same instance after that instance tried
 * to settle and never learned the outcome (facilitator timeout): it may settle
 * again, so a payment that did land is delivered once rather than never.
 */

const HASH_PREFIX_TRANSACTION_ID = Buffer.from("54584E00", "hex"); // "TXN\0"

/** The XRPL transaction id of a signed transaction blob (SHA-512Half of prefix + blob). */
export function transactionHash(signedTxBlob) {
  if (typeof signedTxBlob !== "string" || !/^([0-9A-Fa-f]{2})+$/.test(signedTxBlob)) return null;
  const digest = createHash("sha512")
    .update(Buffer.concat([HASH_PREFIX_TRANSACTION_ID, Buffer.from(signedTxBlob, "hex")]))
    .digest();
  return digest.subarray(0, 32).toString("hex").toUpperCase();
}

/** Asks a rippled JSON-RPC server whether it knows a transaction (validated or pending). */
export function createLedgerClient({ rpcUrl, fetchImpl = fetch, timeoutMs = 5000 }) {
  return {
    async knowsTransaction(hash) {
      const res = await fetchImpl(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "tx", params: [{ transaction: hash, binary: true }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await res.json();
      const result = body?.result ?? {};
      if (result.error === "txnNotFound") return false;
      if (result.status === "success") return true;
      throw new Error(`ledger lookup failed: ${result.error ?? res.status}`);
    },
  };
}

function signedTxBlobOf(paymentHeader) {
  try {
    const payload = JSON.parse(Buffer.from(paymentHeader, "base64").toString("utf8"));
    return payload?.payload?.signedTxBlob;
  } catch {
    return undefined;
  }
}

// Settlement outcomes the SDK reports as "status unknown": the payment may have landed.
const UNKNOWN_OUTCOME = ["submit_failed:", "submit_missing_tx_hash", "validation_failed:"];

/**
 * Wraps a facilitator client so that settle() runs only for a payment no
 * ledger server has seen. verify() is passed through unchanged.
 */
export function createReplayGuardedFacilitator({ facilitator, ledger, ttlSeconds, now = () => Date.now() }) {
  // Per-instance memory: hash -> { state: "in_flight" | "unknown" | "settled", until }.
  const attempts = new Map();
  const refuse = (errorReason) => ({ success: false, errorReason, transaction: "", network: "" });

  function remember(hash, state) {
    attempts.set(hash, { state, until: now() + ttlSeconds * 1000 });
  }
  function prune() {
    const t = now();
    for (const [hash, entry] of attempts) if (entry.until < t) attempts.delete(hash);
  }

  return {
    verify: (params) => facilitator.verify(params),

    async settle(params) {
      prune();
      const hash = transactionHash(signedTxBlobOf(params.paymentHeader));
      if (!hash) return refuse("invalid_payment_payload");

      const previous = attempts.get(hash)?.state;
      if (previous === "settled") return refuse("payment_already_used");
      if (previous === "in_flight") return refuse("payment_in_progress");

      remember(hash, "in_flight");
      if (previous !== "unknown") {
        let seen;
        try {
          seen = await ledger.knowsTransaction(hash);
        } catch (err) {
          attempts.delete(hash);
          console.error("replay guard:", err instanceof Error ? err.message : err);
          return refuse("ledger_unavailable");
        }
        if (seen) {
          remember(hash, "settled");
          return refuse("payment_already_used");
        }
      }

      let settlement;
      try {
        settlement = await facilitator.settle(params);
      } catch (err) {
        remember(hash, "unknown");
        throw err;
      }
      if (settlement.success) {
        remember(hash, "settled");
      } else if (UNKNOWN_OUTCOME.some((p) => String(settlement.errorReason ?? "").startsWith(p))) {
        remember(hash, "unknown");
      } else {
        attempts.delete(hash);
      }
      return settlement;
    },
  };
}
