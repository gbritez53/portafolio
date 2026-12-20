// Where a payment came from and how it was confirmed. Pure rules over data the server already stores; shared by the
// server (to project payments) and both panels (to label them). Nothing here decides a payment.
import { ACTIVITY_ACTION_LABELS, type ActivityActor, type AgentActivity, type AgentPayment, type PaymentConfirmation, type PaymentOrigin, type PaymentProviderId } from "@/types/agents";

export type { PaymentConfirmation, PaymentOrigin };

export const PAYMENT_ORIGIN_LABELS: Record<PaymentOrigin, string> = {
  stripe_live: "Stripe — Pago real",
  stripe_test: "Stripe Sandbox — Pago de prueba",
  internal_simulation: "Simulación interna — Sin Stripe",
  manual: "Cobro manual real",
};

/** Stripe test-mode payments are stored as simulated with a `stripe_test:` reference (decision D1). */
const STRIPE_TEST_PREFIX = "stripe_test:";

export function paymentOrigin(payment: Pick<AgentPayment, "provider" | "providerRef">): PaymentOrigin {
  if (payment.provider === "stripe") return "stripe_live";
  if (payment.provider === "simulated") return payment.providerRef.startsWith(STRIPE_TEST_PREFIX) ? "stripe_test" : "internal_simulation";
  return "manual";
}

export const isStripeOrigin = (origin: PaymentOrigin) => origin === "stripe_live" || origin === "stripe_test";

/**
 * How a payment was confirmed. Stripe rows written since the channel is recorded say `stripe:webhook` or
 * `stripe:sync` in `confirmed_by`; older ones say only `stripe`, so their channel is unknown, never guessed.
 */
export const PAYMENT_CONFIRMATION_LABELS: Record<PaymentConfirmation, string> = {
  webhook: "Confirmado por el webhook de Stripe",
  sync: "Sincronizado mediante una consulta a Stripe",
  owner: "Registrado por Gabriel",
  unknown: "Origen de la confirmación no registrado",
};

/** Value stored in `agent_payments.confirmed_by` for a Stripe row, by channel. */
export type StripeChannel = "webhook" | "sync";
export const stripeConfirmedBy = (channel: StripeChannel) => `stripe:${channel}`;

export function paymentConfirmation(row: { provider: PaymentProviderId; providerRef: string; confirmedBy: string }): PaymentConfirmation {
  if (!isStripeOrigin(paymentOrigin(row))) return "owner";
  if (row.confirmedBy === stripeConfirmedBy("webhook")) return "webhook";
  if (row.confirmedBy === stripeConfirmedBy("sync")) return "sync";
  return "unknown";
}

/**
 * Origin of a payment from its activity row. Stripe confirmations are written by the system and owner payments by
 * Gabriel, with `payment.confirmed` for real money and `payment.simulated` for test money: historical rows included.
 */
const ACTIVITY_ORIGINS: Record<string, Partial<Record<ActivityActor, PaymentOrigin>>> = {
  "payment.confirmed": { system: "stripe_live", owner: "manual" },
  "payment.simulated": { system: "stripe_test", owner: "internal_simulation" },
};

export function activityPaymentOrigin(entry: Pick<AgentActivity, "action" | "actor">): PaymentOrigin | null {
  return ACTIVITY_ORIGINS[entry.action]?.[entry.actor] ?? null;
}

/** Title of an activity row: its action, plus the payment origin when the row records a payment. */
export function activityTitle(entry: Pick<AgentActivity, "action" | "actor">): string {
  const label = ACTIVITY_ACTION_LABELS[entry.action] ?? entry.action;
  const origin = activityPaymentOrigin(entry);
  return origin ? `${label} · ${PAYMENT_ORIGIN_LABELS[origin]}` : label;
}
