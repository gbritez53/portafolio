// Pure rules of Stripe payment links: who may get one, which state Vera sees and which actions she can take.
import type { RuleResult } from "@/lib/agents/quotes";
import type { CheckoutSessionStatus, OrderPaymentStatus, OrderWorkStatus, PaymentLinkState, QuoteApprovalState, QuoteStatus } from "@/types/agents";

export interface LinkStateInput {
  paymentStatus: OrderPaymentStatus;
  /** Confirmed payments and refunds of the order, in cents. */
  paidCents: number;
  refundedCents: number;
  checkout: { status: CheckoutSessionStatus; expiresAt: string | null; sharedAt: string | null } | null;
  now: number;
}

export function paymentLinkState(input: LinkStateInput): PaymentLinkState {
  if (input.refundedCents > 0) return input.refundedCents >= input.paidCents ? "refunded" : "partially_refunded";
  if (input.paymentStatus === "paid") return "paid";
  const checkout = input.checkout;
  if (!checkout) return "not_generated";
  switch (checkout.status) {
    case "needs_review":
      return "needs_review";
    case "processing":
      return "processing";
    case "paid":
      return "paid";
    case "failed":
      return "failed";
    case "expired":
      return "expired";
    case "canceled":
      return "canceled";
    case "creating":
      return "not_generated";
    case "open":
      if (checkout.expiresAt && Date.parse(checkout.expiresAt) <= input.now) return "expired";
      return checkout.sharedAt ? "awaiting_payment" : "generated";
  }
}

export interface LinkActions {
  generate: boolean;
  copy: boolean;
  refresh: boolean;
}

const GENERATABLE: PaymentLinkState[] = ["not_generated", "expired", "canceled", "failed"];
const COPYABLE: PaymentLinkState[] = ["generated", "awaiting_payment"];

export function paymentLinkActions(state: PaymentLinkState, order: { workStatus: OrderWorkStatus; amountCents: number }): LinkActions {
  const payable = order.workStatus !== "cancelled" && order.amountCents > 0;
  return {
    generate: payable && GENERATABLE.includes(state),
    copy: COPYABLE.includes(state),
    refresh: state !== "not_generated",
  };
}

export interface EligibilityOrder {
  workStatus: OrderWorkStatus;
  paymentStatus: OrderPaymentStatus;
  amountCents: number;
}

export interface EligibilityQuote {
  status: QuoteStatus;
  approvalRequired: boolean;
  approvalState: QuoteApprovalState;
  totalCents: number;
}

/** The link's Stripe mode must match the order: test links only for test orders, live links only for real ones (D9). */
export function checkLinkMode(order: { sandbox: boolean }, mode: "test" | "live"): RuleResult {
  if (!order.sandbox && mode === "test") {
    return { ok: false, code: "test_link_real_order", error: "Este pedido es real: los enlaces de prueba de Stripe solo sirven para pedidos de prueba." };
  }
  if (order.sandbox && mode === "live") {
    return { ok: false, code: "live_link_test_order", error: "Este pedido es de prueba: no se puede cobrar con Stripe en modo real." };
  }
  return { ok: true };
}

/** Server-side gate before any Checkout Session is created. The amount always comes from the stored order. */
export function checkLinkEligibility(order: EligibilityOrder, quote: EligibilityQuote): RuleResult {
  if (order.workStatus === "cancelled") return { ok: false, code: "order_cancelled", error: "Este pedido está cancelado: no se puede cobrar." };
  if (order.paymentStatus === "paid") return { ok: false, code: "already_paid", error: "Este pedido ya está cobrado." };
  if (order.paymentStatus === "refunded") return { ok: false, code: "order_refunded", error: "Este pedido tiene una devolución: no se genera otro enlace." };
  if (order.amountCents <= 0) return { ok: false, code: "invalid_amount", error: "Un pedido de 0 € no necesita enlace de pago." };
  if (quote.status !== "accepted") return { ok: false, code: "quote_not_accepted", error: "El presupuesto de este pedido no está aceptado." };
  if (quote.approvalRequired && quote.approvalState !== "approved") {
    return { ok: false, code: "approval_required", error: "Este encargo necesita la aprobación de Gabriel antes de cobrarlo." };
  }
  if (quote.totalCents !== order.amountCents) {
    return { ok: false, code: "amount_mismatch", error: "El importe del pedido no coincide con el presupuesto aceptado. Pide ayuda a Gabriel." };
  }
  return { ok: true };
}
