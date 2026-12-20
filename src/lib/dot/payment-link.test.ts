import { describe, expect, it } from "vitest";
import {
  confirmationText, generateLabel, interventionMessage, orderLinkState, paymentBlockVisible, paymentStateTone, pendingCents,
} from "@/lib/dot/payment-link";
import type { AgentCheckout, Order, PaymentLinkState } from "@/types/agents";

// Intl es-ES separates the currency symbol with a non-breaking space: normalise to compare.
const plain = (text: string) => text.replace(/\s/g, " ");

function checkout(overrides: Partial<AgentCheckout> = {}): AgentCheckout {
  return {
    id: "c1",
    status: "open",
    state: "generated",
    livemode: false,
    amountCents: 2500,
    url: "https://checkout.stripe.com/c/pay/cs_test_1",
    expiresAt: "2026-12-20T10:00:00.000Z",
    sharedAt: null,
    completedAt: null,
    createdAt: "2026-12-19T10:00:00.000Z",
    refundedCents: 0,
    ...overrides,
  };
}

type OrderInput = Pick<Order, "code" | "amountCents" | "paymentStatus" | "workStatus" | "checkout">;
const order = (overrides: Partial<OrderInput> = {}): OrderInput => ({
  code: "PED-0001", amountCents: 2500, paymentStatus: "unpaid", workStatus: "in_progress", checkout: null, ...overrides,
});

describe("paymentBlockVisible", () => {
  it("shows the payment block for an order that is not cancelled and has an amount", () => {
    expect(paymentBlockVisible(order())).toBe(true);
    expect(paymentBlockVisible(order({ workStatus: "delivered", paymentStatus: "paid" }))).toBe(true);
  });

  it("hides the payment block for a cancelled order", () => {
    expect(paymentBlockVisible(order({ workStatus: "cancelled" }))).toBe(false);
  });

  it("hides the payment block for an order of 0 €", () => {
    expect(paymentBlockVisible(order({ amountCents: 0 }))).toBe(false);
  });
});

describe("orderLinkState", () => {
  it("uses the state computed by the server when the order has a link", () => {
    expect(orderLinkState(order({ checkout: checkout({ state: "awaiting_payment" }) }))).toBe("awaiting_payment");
  });

  it("is not_generated for an unpaid order without a link", () => {
    expect(orderLinkState(order())).toBe("not_generated");
  });

  it("does not offer a link for an order already paid or refunded outside Stripe", () => {
    expect(orderLinkState(order({ paymentStatus: "paid" }))).toBe("paid");
    expect(orderLinkState(order({ paymentStatus: "refunded" }))).toBe("refunded");
  });
});

describe("paymentStateTone", () => {
  const cases: Array<[PaymentLinkState, string]> = [
    ["paid", "success"],
    ["generated", "warning"],
    ["awaiting_payment", "warning"],
    ["processing", "warning"],
    ["failed", "danger"],
    ["needs_review", "danger"],
    ["not_generated", "neutral"],
    ["expired", "neutral"],
    ["partially_refunded", "neutral"],
    ["refunded", "neutral"],
  ];
  it.each(cases)("%s -> %s", (state, tone) => {
    expect(paymentStateTone(state)).toBe(tone);
  });
});

describe("pendingCents", () => {
  it("is the order amount while the order is not paid", () => {
    expect(pendingCents(order(), "awaiting_payment")).toBe(2500);
    expect(pendingCents(order(), "expired")).toBe(2500);
  });

  it("is 0 once the order is paid or refunded", () => {
    expect(pendingCents(order({ paymentStatus: "paid" }), "paid")).toBe(0);
    expect(pendingCents(order(), "paid")).toBe(0);
    expect(pendingCents(order(), "partially_refunded")).toBe(0);
    expect(pendingCents(order({ paymentStatus: "refunded" }), "refunded")).toBe(0);
  });
});

describe("confirmationText", () => {
  it("says Stripe has not confirmed while the link is open or processing", () => {
    expect(confirmationText("generated", checkout())).toBe("Stripe aún no ha confirmado el pago.");
    expect(confirmationText("awaiting_payment", checkout({ sharedAt: "2026-12-19T11:00:00.000Z" }))).toBe("Stripe aún no ha confirmado el pago.");
    expect(confirmationText("processing", checkout({ status: "processing", state: "processing" }))).toMatch(/^Stripe aún no ha confirmado el pago\./);
  });

  it("credits Stripe only when the Stripe session itself is paid", () => {
    expect(confirmationText("paid", checkout({ status: "paid", state: "paid", livemode: true }))).toBe("Confirmado por Stripe.");
    expect(confirmationText("paid", checkout({ status: "expired", state: "paid", livemode: true }))).toBe("Cobro confirmado por el servidor.");
    expect(confirmationText("paid", null)).toBe("Cobro confirmado por el servidor.");
  });

  it("marks a Stripe test-mode payment as not real income", () => {
    expect(confirmationText("paid", checkout({ status: "paid", state: "paid", livemode: false }))).toBe("Confirmado por Stripe (modo prueba): no cuenta como ingreso real.");
  });

  it("shows the refunded amount of a partial refund", () => {
    expect(plain(confirmationText("partially_refunded", checkout({ status: "paid", state: "partially_refunded", refundedCents: 1000 })))).toBe("Reembolsado parcialmente: 10,00 €");
  });

  it("describes the remaining states without claiming a confirmation", () => {
    expect(confirmationText("not_generated", null)).toBe("Todavía no hay enlace de pago para este pedido.");
    expect(confirmationText("expired", checkout({ status: "expired", state: "expired" }))).toBe("El enlace caducó sin un pago confirmado.");
    expect(confirmationText("canceled", checkout({ status: "canceled", state: "canceled" }))).toBe("El enlace se canceló sin un pago confirmado.");
    expect(confirmationText("failed", checkout({ status: "failed", state: "failed" }))).toBe("Stripe no pudo completar el pago.");
    expect(plain(confirmationText("refunded", checkout({ status: "paid", state: "refunded", refundedCents: 2500 })))).toBe("Reembolsado por completo: 25,00 €");
    expect(confirmationText("refunded", null)).toBe("Reembolsado por completo.");
    expect(confirmationText("needs_review", checkout({ status: "needs_review", state: "needs_review" }))).toBe("Gabriel tiene que revisar este pago antes de darlo por bueno.");
  });
});

describe("generateLabel", () => {
  it("generates the first link", () => {
    expect(generateLabel("not_generated")).toBe("Generar enlace de pago");
  });

  it("regenerates an expired or failed link with the same action", () => {
    expect(generateLabel("expired")).toBe("Regenerar enlace caducado");
    expect(generateLabel("failed")).toBe("Regenerar enlace caducado");
  });
});

describe("interventionMessage", () => {
  it("prefills the request to Gabriel with the order code", () => {
    expect(interventionMessage(order())).toBe("Necesito ayuda con el cobro del pedido PED-0001.");
  });
});
