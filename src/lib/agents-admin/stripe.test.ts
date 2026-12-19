import { describe, expect, it } from "vitest";
import { isStripePayment, paymentProviderLabel, paidThroughStripe, reviewReasonLabel, stripeModeLabel } from "@/lib/agents-admin/stripe";
import type { AgentPayment } from "@/types/agents";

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
  ...extra,
});

describe("payment provider label", () => {
  it("labels a live Stripe payment «Stripe» and a test-mode one «Stripe (prueba)», never «Simulado»", () => {
    expect(paymentProviderLabel(payment({ provider: "stripe", providerRef: "pi_123" }))).toBe("Stripe");
    expect(paymentProviderLabel(payment({ provider: "simulated", simulated: true, providerRef: "stripe_test:pi_123" }))).toBe("Stripe (prueba)");
  });

  it("keeps the existing labels for manual and simulated payments", () => {
    expect(paymentProviderLabel(payment())).toBe("Confirmado manualmente");
    expect(paymentProviderLabel(payment({ provider: "simulated", simulated: true, providerRef: "sim_1" }))).toBe("Simulado (solo pruebas locales)");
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
