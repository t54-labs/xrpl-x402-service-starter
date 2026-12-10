/**
 * Invoice store backed by a Redis REST API (Upstash, or Redis added to a Vercel
 * project from the Marketplace).
 *
 * Every 402 issues an invoice that the paid retry must find again. The SDK's
 * default store lives in process memory, which is fine for one long-running
 * server. On serverless platforms the paid retry can land on another instance,
 * so production deployments there should use a shared store like this one.
 */
export function createRedisInvoiceStore({ url, token, fetchImpl = fetch, prefix = "x402:invoice:" }) {
  async function command(args) {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      throw new Error(`invoice store request failed (${res.status}): ${body.error ?? "unknown error"}`);
    }
    return body.result;
  }

  return {
    async put(invoiceId, requirements, { ttlSeconds }) {
      await command(["SET", prefix + invoiceId, JSON.stringify(requirements), "EX", String(ttlSeconds)]);
    },
    async get(invoiceId) {
      const raw = await command(["GET", prefix + invoiceId]);
      return typeof raw === "string" ? JSON.parse(raw) : undefined;
    },
    async consume(invoiceId) {
      await command(["DEL", prefix + invoiceId]);
    },
  };
}
