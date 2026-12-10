import { randomBytes } from "node:crypto";

/**
 * Stateless invoices.
 *
 * Each 402 names an invoice id, and the paid retry must find that invoice
 * again. The SDK's default store keeps invoices in process memory, so on a
 * serverless platform a retry that reaches another instance would be refused.
 *
 * Here the invoice id carries its own expiry: 24 random hex digits followed by
 * the expiry as 8 hex digits (unix seconds). Any instance can then rebuild the
 * quote from the configuration alone. The id grants nothing: the quote is
 * rebuilt from this service's own settings, the buyer must still pay that
 * exact quote, and replays are stopped by the replay guard (see replayGuard.js),
 * not by keeping the invoice secret. That is why no signing secret is needed.
 */

const INVOICE_ID = /^[0-9A-F]{24}([0-9A-F]{8})$/;
const CLOCK_SKEW_SECONDS = 60;

export function createInvoiceIdFactory({ ttlSeconds, now = () => Date.now() }) {
  return () => {
    const expiry = Math.floor(now() / 1000) + ttlSeconds;
    return randomBytes(12).toString("hex").toUpperCase() + expiry.toString(16).toUpperCase().padStart(8, "0");
  };
}

/** Seconds since the epoch at which the invoice expires, or null for a malformed or out-of-range id. */
export function invoiceExpiry(invoiceId, { ttlSeconds, now = () => Date.now() }) {
  const match = typeof invoiceId === "string" ? INVOICE_ID.exec(invoiceId) : null;
  if (!match) return null;
  const expiry = parseInt(match[1], 16);
  const nowSeconds = Math.floor(now() / 1000);
  if (expiry < nowSeconds || expiry > nowSeconds + ttlSeconds + CLOCK_SKEW_SECONDS) return null;
  return expiry;
}

/**
 * An invoice store for the SDK (put/get/consume) that needs no shared state.
 * `quoteFor(invoiceId)` must return the payment requirements exactly as the
 * SDK quotes them in the 402 (see service.js and the tests that pin this).
 */
export function createStatelessInvoiceStore({ quoteFor, ttlSeconds, now = () => Date.now() }) {
  // Invoices this instance has delivered. Other instances rely on the replay guard.
  const consumed = new Map();

  function prune() {
    const nowSeconds = Math.floor(now() / 1000);
    for (const [id, expiry] of consumed) if (expiry < nowSeconds) consumed.delete(id);
  }

  return {
    put() {
      // Nothing to store: the id itself is the invoice.
    },
    get(invoiceId) {
      if (consumed.has(invoiceId)) return undefined;
      if (invoiceExpiry(invoiceId, { ttlSeconds, now }) === null) return undefined;
      return quoteFor(invoiceId);
    },
    consume(invoiceId) {
      prune();
      const expiry = invoiceExpiry(invoiceId, { ttlSeconds, now });
      if (expiry !== null) consumed.set(invoiceId, expiry);
    },
  };
}
