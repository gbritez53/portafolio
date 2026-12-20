import { describe, expect, it } from "vitest";
import { adminPaymentLinkUrl, isStripePayment, paymentProviderLabel, paidThroughStripe, reviewReasonLabel, safeStripeCheckoutUrl, stripeModeLabel } from "@/lib/agents-admin/stripe";
import type { AgentPayment, OwnerCheckout, PaymentLinkState } from "@/types/agents";

const payment = (extra: Partial<AgentPayment> = {}): AgentPayment => ({
  id: "p1",
  orderId: "o1",
  agentId: "a1",
  provider: "manual",
  providerRef: "manual:ref",
  kind: "payment",
  amountCents: 4000,
  commissionCents: 0,
  status: "confirmed",
  simulated: false,
  note: "",
  confirmedAt: "2026-12-19T10:00:00.000Z",
  createdAt: "2026-12-19T10:00:00.000Z",
  confirmation: "owner",
  ...extra,
});

describe("payment provider label", () => {
  it("labels a live Stripe payment as real and a test-mode one as Stripe Sandbox, never as an internal simulation", () => {
    expect(paymentProviderLabel(payment({ provider: "stripe", providerRef: "pi_123" }))).toBe("Stripe — Pago real");
    expect(paymentProviderLabel(payment({ provider: "simulated", simulated: true, providerRef: "stripe_test:pi_123" }))).toBe("Stripe Sandbox — Pago de prueba");
  });

  it("labels manual payments and internal simulations without «solo pruebas locales»", () => {
    expect(paymentProviderLabel(payment())).toBe("Cobro manual real");
    expect(paymentProviderLabel(payment({ provider: "simulated", simulated: true, providerRef: "sim_1" }))).toBe("Simulación interna — Sin Stripe");
  });
});

describe("Stripe payments of an order", () => {
  it("detects a payment made through Stripe in either mode", () => {
    expect(isStripePayment(payment({ provider: "stripe" }))).toBe(true);
    expect(isStripePayment(payment({ provider: "simulated", providerRef: "stripe_test:pi_1" }))).toBe(true);
    expect(isStripePayment(payment({ provider: "simulated", providerRef: "sim_1" }))).toBe(false);
    expect(isStripePayment(payment())).toBe(false);
  });

  it("says an order was paid through Stripe only when its confirmed charge was", () => {
    expect(paidThroughStripe([payment({ provider: "stripe" })])).toBe(true);
    expect(paidThroughStripe([payment({ provider: "stripe", status: "failed" as AgentPayment["status"] })])).toBe(false);
    expect(paidThroughStripe([payment()])).toBe(false);
    expect(paidThroughStripe([])).toBe(false);
  });
});

describe("Stripe labels", () => {
  it("names the review reasons the server stores, and falls back for an unknown one", () => {
    expect(reviewReasonLabel("amount_mismatch")).toBe("Stripe ha cobrado un importe distinto del pedido.");
    expect(reviewReasonLabel("duplicate_payment")).toBe("Cobro duplicado: el pedido ya estaba cobrado. Devuélvelo desde Stripe.");
    expect(reviewReasonLabel("something_new")).toBe("Revisa este cobro en Stripe.");
    expect(reviewReasonLabel("")).toBe("");
  });

  it("matches every reason the server can store, word for word", async () => {
    const { REVIEW_REASONS } = await import("@/lib/server/agents/payments/checkout");
    for (const [reason, label] of Object.entries(REVIEW_REASONS)) expect(reviewReasonLabel(reason), reason).toBe(label);
  });

  it("names the mode of a link", () => {
    expect(stripeModeLabel(true)).toBe("Real");
    expect(stripeModeLabel(false)).toBe("Prueba");
  });
});

describe("Stripe link URL in the owner panel", () => {
  it("accepts only an https URL on checkout.stripe.com", () => {
    expect(safeStripeCheckoutUrl("https://checkout.stripe.com/c/pay/cs_test_a1")).toBe("https://checkout.stripe.com/c/pay/cs_test_a1");
    for (const url of [
      "http://checkout.stripe.com/c/pay/cs_test_a1",
      "https://checkout.stripe.com.evil.example/c/pay/cs_test_a1",
      "https://evil.example/checkout.stripe.com",
      "https://user:pass@checkout.stripe.com/c/pay/cs_test_a1",
      "https://checkout.stripe.com:8443/c/pay/cs_test_a1",
      "javascript:alert(1)",
      "",
      null,
    ]) {
      expect(safeStripeCheckoutUrl(url)).toBeNull();
    }
  });

  const checkout = (state: PaymentLinkState, url: string | null = "https://checkout.stripe.com/c/pay/cs_test_a1"): OwnerCheckout => ({
    id: "c1", status: "open", state, livemode: false, amountCents: 4000, url, expiresAt: null, sharedAt: null, completedAt: null,
    createdAt: "2026-12-19T10:00:00.000Z", refundedCents: 0, stripeSessionId: "cs_test_a1", paymentIntentId: null, paymentId: null,
    feeCents: null, netCents: null, reviewReason: "",
  });
  const unpaid = { workStatus: "pending" as const, paymentStatus: "unpaid" as const };

  it("offers the link only while it is generated or awaiting payment on an unpaid, open order", () => {
    expect(adminPaymentLinkUrl(unpaid, checkout("generated"))).toBe("https://checkout.stripe.com/c/pay/cs_test_a1");
    expect(adminPaymentLinkUrl(unpaid, checkout("awaiting_payment"))).toBe("https://checkout.stripe.com/c/pay/cs_test_a1");
    for (const state of ["not_generated", "processing", "paid", "failed", "expired", "canceled", "partially_refunded", "refunded", "needs_review"] as PaymentLinkState[]) {
      expect(adminPaymentLinkUrl(unpaid, checkout(state))).toBeNull();
    }
  });

  it("never offers a link for a paid or cancelled order, or with an unsafe URL", () => {
    expect(adminPaymentLinkUrl({ ...unpaid, paymentStatus: "paid" }, checkout("awaiting_payment"))).toBeNull();
    expect(adminPaymentLinkUrl({ ...unpaid, workStatus: "cancelled" }, checkout("awaiting_payment"))).toBeNull();
    expect(adminPaymentLinkUrl(unpaid, checkout("awaiting_payment", "https://evil.example/pay"))).toBeNull();
    expect(adminPaymentLinkUrl(unpaid, checkout("awaiting_payment", null))).toBeNull();
  });
});
