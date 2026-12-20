// Stripe in the owner panel: labels and checks over data the server already sent. The server decides every state.
import { PAYMENT_PROVIDER_LABELS, type AgentPayment } from "@/types/agents";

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

/** Test-mode Stripe payments are stored as simulated with a `stripe_test:` reference (decision D1). */
const isStripeTest = (payment: AgentPayment) => payment.providerRef.startsWith("stripe_test:");

export const isStripePayment = (payment: AgentPayment) => payment.provider === "stripe" || isStripeTest(payment);

export function paymentProviderLabel(payment: AgentPayment): string {
  if (payment.provider === "stripe") return "Stripe";
  if (isStripeTest(payment)) return "Stripe (prueba)";
  return PAYMENT_PROVIDER_LABELS[payment.provider];
}

/** The confirmed charge of the order came through Stripe: its refunds are made in Stripe, never recorded by hand. */
export const paidThroughStripe = (payments: AgentPayment[]) =>
  payments.some((payment) => payment.kind === "payment" && payment.status === "confirmed" && isStripePayment(payment));

export const stripeModeLabel = (livemode: boolean) => (livemode ? "Real" : "Prueba");
