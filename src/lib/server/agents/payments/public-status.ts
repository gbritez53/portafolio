// What the public success page may say about a payment. Read-only on purpose: visiting /pago/exito never confirms
// anything; only the verified webhook (or the server-side sync with the Stripe API) records a payment.
import { getTurso } from "@/lib/turso";

export type PublicPaymentStatus = "confirmed" | "pending" | "failed" | "unknown";

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{1,250}$/;

export async function publicPaymentStatus(sessionId: string | null): Promise<PublicPaymentStatus> {
  if (!sessionId || !SESSION_ID.test(sessionId)) return "unknown";
  try {
    const result = await (await getTurso()).execute({ sql: "SELECT status FROM agent_checkout_sessions WHERE stripe_session_id = ?", args: [sessionId] });
    const status = result.rows[0]?.status;
    if (status === "paid") return "confirmed";
    // Stripe reported the payment as failed (e.g. a declined SEPA debit): nothing was charged.
    if (status === "failed") return "failed";
    // Closed without payment: promise nothing. needs_review means Stripe did charge and Gabriel reviews it.
    if (status === undefined || status === "expired" || status === "canceled") return "unknown";
    return "pending";
  } catch {
    return "unknown";
  }
}
