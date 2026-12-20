import { describe, expect, it } from "vitest";
import { checkLinkEligibility, paymentLinkActions, paymentLinkState } from "@/lib/agents/checkout";
import { PAYMENT_LINK_STATE_LABELS } from "@/types/agents";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const base = { paymentStatus: "unpaid" as const, paidCents: 0, refundedCents: 0, now: NOW };
const open = { status: "open" as const, expiresAt: "2026-12-20T12:00:00Z", sharedAt: null };

describe("paymentLinkState", () => {
  it("covers the nine visual states the user listed, plus review", () => {
    expect(paymentLinkState({ ...base, checkout: null })).toBe("not_generated");
    expect(paymentLinkState({ ...base, checkout: open })).toBe("generated");
    expect(paymentLinkState({ ...base, checkout: { ...open, sharedAt: "2026-12-19T11:00:00Z" } })).toBe("awaiting_payment");
    expect(paymentLinkState({ ...base, checkout: { ...open, status: "processing" } })).toBe("processing");
    expect(paymentLinkState({ ...base, paymentStatus: "paid", paidCents: 5000, checkout: { ...open, status: "paid" } })).toBe("paid");
    expect(paymentLinkState({ ...base, checkout: { ...open, status: "failed" } })).toBe("failed");
    expect(paymentLinkState({ ...base, checkout: { ...open, status: "expired" } })).toBe("expired");
    expect(paymentLinkState({ ...base, paymentStatus: "refunded", paidCents: 5000, refundedCents: 2000, checkout: { ...open, status: "paid" } })).toBe("partially_refunded");
    expect(paymentLinkState({ ...base, paymentStatus: "refunded", paidCents: 5000, refundedCents: 5000, checkout: { ...open, status: "paid" } })).toBe("refunded");
    expect(paymentLinkState({ ...base, checkout: { ...open, status: "needs_review" } })).toBe("needs_review");
    expect(PAYMENT_LINK_STATE_LABELS).toMatchObject({
      not_generated: "Pendiente de generar enlace", generated: "Enlace generado", awaiting_payment: "Esperando pago", processing: "Pago en procesamiento",
      paid: "Pago confirmado", failed: "Pago fallido", expired: "Enlace caducado", partially_refunded: "Reembolso parcial", refunded: "Reembolso completo", canceled: "Enlace cancelado",
    });
  });

  it("treats an open link past its expiry as expired before Stripe says so", () => {
    expect(paymentLinkState({ ...base, checkout: { ...open, expiresAt: "2026-12-19T11:59:00Z" } })).toBe("expired");
  });

  it("shows an order paid by another way (manual) as paid even if its last link was cancelled", () => {
    expect(paymentLinkState({ ...base, paymentStatus: "paid", paidCents: 5000, checkout: { ...open, status: "canceled" } })).toBe("paid");
    // A canceled link is its own state, no longer folded into «caducado».
    expect(paymentLinkState({ ...base, checkout: { ...open, status: "canceled" } })).toBe("canceled");
  });
});

describe("paymentLinkActions", () => {
  const order = { workStatus: "in_progress" as const, amountCents: 5000 };
  it("lets Vera generate only when there is no usable link, and copy only an open one", () => {
    expect(paymentLinkActions("not_generated", order)).toEqual({ generate: true, copy: false, refresh: false });
    expect(paymentLinkActions("expired", order)).toEqual({ generate: true, copy: false, refresh: true });
    expect(paymentLinkActions("failed", order)).toEqual({ generate: true, copy: false, refresh: true });
    expect(paymentLinkActions("canceled", order)).toEqual({ generate: true, copy: false, refresh: true });
    expect(paymentLinkActions("generated", order)).toEqual({ generate: false, copy: true, refresh: true });
    expect(paymentLinkActions("awaiting_payment", order)).toEqual({ generate: false, copy: true, refresh: true });
    expect(paymentLinkActions("paid", order)).toEqual({ generate: false, copy: false, refresh: true });
    expect(paymentLinkActions("refunded", order)).toEqual({ generate: false, copy: false, refresh: true });
  });

  it("never offers a link for a cancelled or free order", () => {
    expect(paymentLinkActions("not_generated", { ...order, workStatus: "cancelled" }).generate).toBe(false);
    expect(paymentLinkActions("not_generated", { ...order, amountCents: 0 }).generate).toBe(false);
  });
});

describe("checkLinkEligibility", () => {
  const order = { workStatus: "in_progress" as const, paymentStatus: "unpaid" as const, amountCents: 5000 };
  const quote = { status: "accepted" as const, approvalRequired: false, approvalState: "not_required" as const, totalCents: 5000 };

  it("accepts a valid, accepted, unpaid order whose amount matches the quote", () => {
    expect(checkLinkEligibility(order, quote)).toEqual({ ok: true });
  });

  it("rejects cancelled, paid, refunded and free orders", () => {
    expect(checkLinkEligibility({ ...order, workStatus: "cancelled" }, quote)).toMatchObject({ ok: false, code: "order_cancelled" });
    expect(checkLinkEligibility({ ...order, paymentStatus: "paid" }, quote)).toMatchObject({ ok: false, code: "already_paid" });
    expect(checkLinkEligibility({ ...order, paymentStatus: "refunded" }, quote)).toMatchObject({ ok: false, code: "order_refunded" });
    expect(checkLinkEligibility({ ...order, amountCents: 0 }, { ...quote, totalCents: 0 })).toMatchObject({ ok: false, code: "invalid_amount" });
  });

  it("requires the quote to be accepted, approved when the limit requires it, and to match the order amount", () => {
    expect(checkLinkEligibility(order, { ...quote, status: "sent" })).toMatchObject({ ok: false, code: "quote_not_accepted" });
    expect(checkLinkEligibility(order, { ...quote, approvalRequired: true, approvalState: "pending" })).toMatchObject({ ok: false, code: "approval_required" });
    expect(checkLinkEligibility(order, { ...quote, approvalRequired: true, approvalState: "approved" })).toEqual({ ok: true });
    expect(checkLinkEligibility(order, { ...quote, totalCents: 4999 })).toMatchObject({ ok: false, code: "amount_mismatch" });
  });
});
