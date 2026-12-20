// Pure display rules of the payment block in /dot Pedidos. The state always comes from the server:
// nothing here confirms a payment, it only chooses how to show what the server reported.
import { formatCents } from "@/lib/dot/format";
import type { AgentCheckout, Order, PaymentLinkState } from "@/types/agents";

export type PaymentTone = "neutral" | "success" | "warning" | "danger";

type PaymentOrder = Pick<Order, "code" | "amountCents" | "paymentStatus" | "workStatus" | "checkout">;

/** Only orders that can still be charged something show the payment block. */
export function paymentBlockVisible(order: Pick<Order, "workStatus" | "amountCents">): boolean {
  return order.workStatus !== "cancelled" && order.amountCents > 0;
}

/** Link state of an order. Without a link, an order paid or refunded outside Stripe must not offer a new one. */
export function orderLinkState(order: Pick<Order, "paymentStatus" | "checkout">): PaymentLinkState {
  if (order.checkout) return order.checkout.state;
  if (order.paymentStatus === "paid") return "paid";
  if (order.paymentStatus === "refunded") return "refunded";
  return "not_generated";
}

const TONES: Partial<Record<PaymentLinkState, PaymentTone>> = {
  paid: "success",
  generated: "warning",
  awaiting_payment: "warning",
  processing: "warning",
  failed: "danger",
  needs_review: "danger",
};

export const paymentStateTone = (state: PaymentLinkState): PaymentTone => TONES[state] ?? "neutral";

const SETTLED: PaymentLinkState[] = ["paid", "partially_refunded", "refunded"];

/** Amount still to collect: the whole order until it is paid, then nothing. */
export function pendingCents(order: Pick<Order, "amountCents" | "paymentStatus">, state: PaymentLinkState): number {
  return order.paymentStatus === "unpaid" && !SETTLED.includes(state) ? order.amountCents : 0;
}

const NOT_CONFIRMED = "Stripe aún no ha confirmado el pago.";

/** One sentence about the confirmation, derived only from the server state. */
export function confirmationText(state: PaymentLinkState, checkout: AgentCheckout | null): string {
  switch (state) {
    case "not_generated":
      return "Todavía no hay enlace de pago para este pedido.";
    case "generated":
    case "awaiting_payment":
      return NOT_CONFIRMED;
    case "processing":
      return `${NOT_CONFIRMED} El pago está en proceso.`;
    case "paid":
      // Credit Stripe only when its own session is paid; a manual payment is confirmed by the server.
      if (checkout?.status !== "paid") return "Cobro confirmado por el servidor.";
      return checkout.livemode ? "Confirmado por Stripe." : "Confirmado por Stripe (modo prueba): no cuenta como ingreso real.";
    case "failed":
      return "Stripe no pudo completar el pago.";
    case "expired":
      return "El enlace caducó sin un pago confirmado.";
    case "canceled":
      return "El enlace se canceló sin un pago confirmado.";
    case "partially_refunded":
      return `Reembolsado parcialmente: ${formatCents(checkout?.refundedCents ?? 0)}`;
    case "refunded":
      return checkout?.refundedCents ? `Reembolsado por completo: ${formatCents(checkout.refundedCents)}` : "Reembolsado por completo.";
    case "needs_review":
      return "Gabriel tiene que revisar este pago antes de darlo por bueno.";
  }
}

/** The generate action renews an expired or failed link; only its label changes. */
export const generateLabel = (state: PaymentLinkState) => (state === "not_generated" ? "Generar enlace de pago" : state === "canceled" ? "Generar un enlace nuevo" : "Regenerar enlace caducado");

export const interventionMessage = (order: Pick<PaymentOrder, "code">) => `Necesito ayuda con el cobro del pedido ${order.code}.`;
