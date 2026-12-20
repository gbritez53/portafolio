// Stripe in the owner panel: labels and checks over data the server already sent. The server decides every state.
import { isStripeOrigin, PAYMENT_ORIGIN_LABELS, paymentOrigin } from "@/lib/agents/payment-origin";
import type { AgentPayment, OrderPaymentStatus, OrderWorkStatus, OwnerCheckout } from "@/types/agents";

/**
 * Client copy of REVIEW_REASONS (src/lib/server/agents/payments/checkout.ts), which is server-only.
 * Keep both lists in step when a reason is added.
 */
const REVIEW_REASON_LABELS: Record<string, string> = {
  identity_mismatch: "La sesión de Stripe no corresponde a este enlace.",
  amount_mismatch: "Stripe ha cobrado un importe distinto del pedido.",
  currency_mismatch: "Stripe ha cobrado en una moneda distinta del euro.",
  missing_payment_intent: "Stripe no ha devuelto el pago asociado.",
  no_payment_required: "Stripe ha cerrado la sesión sin cobro.",
  duplicate_payment: "Cobro duplicado: el pedido ya estaba cobrado. Devuélvelo desde Stripe.",
  create_mismatch: "Stripe ha creado una sesión que no coincide con el pedido.",
  concurrent_session: "Stripe ha completado una sesión anterior mientras había otra activa.",
  order_mode_mismatch: "El modo del cobro (prueba o real) no coincide con el pedido: no se ha registrado.",
};

export const reviewReasonLabel = (reason: string) => (reason ? REVIEW_REASON_LABELS[reason] ?? "Revisa este cobro en Stripe." : "");

export const isStripePayment = (payment: AgentPayment) => isStripeOrigin(paymentOrigin(payment));

/** Origin of the payment: Stripe (real), Stripe Sandbox (test), internal simulation or manual. */
export const paymentProviderLabel = (payment: AgentPayment): string => PAYMENT_ORIGIN_LABELS[paymentOrigin(payment)];

/** The confirmed charge of the order came through Stripe: its refunds are made in Stripe, never recorded by hand. */
export const paidThroughStripe = (payments: AgentPayment[]) =>
  payments.some((payment) => payment.kind === "payment" && payment.status === "confirmed" && isStripePayment(payment));

export const stripeModeLabel = (livemode: boolean) => (livemode ? "Real" : "Prueba");

/** Hosted Stripe Checkout pages live on this exact host; anything else is never opened or copied from the panel. */
const STRIPE_CHECKOUT_HOST = "checkout.stripe.com";

/** The URL itself when it is an https page on checkout.stripe.com, without credentials or a custom port; otherwise null. */
export function safeStripeCheckoutUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const ok = url.protocol === "https:" && url.hostname === STRIPE_CHECKOUT_HOST && !url.port && !url.username && !url.password;
  return ok ? value : null;
}

/**
 * The link Gabriel may open or copy: only a valid Stripe URL of a link that is generated or awaiting payment, on an
 * unpaid order that is not cancelled. Opening or copying it is local to the browser: no request, no state change.
 */
export function adminPaymentLinkUrl(order: { workStatus: OrderWorkStatus; paymentStatus: OrderPaymentStatus }, checkout: OwnerCheckout): string | null {
  if (order.workStatus === "cancelled" || order.paymentStatus !== "unpaid") return null;
  if (checkout.state !== "generated" && checkout.state !== "awaiting_payment") return null;
  return safeStripeCheckoutUrl(checkout.url);
}
