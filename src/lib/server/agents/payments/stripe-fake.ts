// In-memory Stripe for automated tests. API calls are simulated; webhook signatures use the real SDK verification.
// Never imported by production code.
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import type { ReadyStripeConfig } from "@/lib/server/agents/payments/stripe-config";
import { StripeGatewayError, type CheckoutSnapshot, type CreateCheckoutInput, type RefundSnapshot, type StripeGateway } from "@/lib/server/agents/payments/stripe-gateway";
import { verifyStripeSignature } from "@/lib/server/agents/payments/stripe-sdk";

export interface FakeStripe extends StripeGateway {
  sessions: Map<string, CheckoutSnapshot>;
  createInputs: CreateCheckoutInput[];
  refunds: RefundSnapshot[];
  /** Number of create calls that actually created a new session (idempotent replays excluded). */
  created: number;
  failNextCreate: boolean;
  pay(sessionId: string, patch?: Partial<CheckoutSnapshot>): CheckoutSnapshot;
  processing(sessionId: string): CheckoutSnapshot;
  failAsync(sessionId: string): CheckoutSnapshot;
  expireNow(sessionId: string): CheckoutSnapshot;
  patch(sessionId: string, patch: Partial<CheckoutSnapshot>): CheckoutSnapshot;
  refund(paymentIntentId: string, amount: number): RefundSnapshot;
}

export function createFakeStripe(config: ReadyStripeConfig): FakeStripe {
  const byKey = new Map<string, string>();
  let counter = 0;
  const fake: FakeStripe = {
    sessions: new Map(),
    createInputs: [],
    refunds: [],
    created: 0,
    failNextCreate: false,

    async createCheckoutSession(input) {
      fake.createInputs.push(input);
      if (fake.failNextCreate) {
        fake.failNextCreate = false;
        throw new StripeGatewayError("request_failed", "No se ha podido contactar con Stripe. Inténtalo de nuevo en unos minutos.");
      }
      const existing = byKey.get(input.idempotencyKey);
      if (existing) return { ...fake.sessions.get(existing)! };
      counter += 1;
      fake.created += 1;
      const id = `cs_${config.mode}_${randomUUID().replaceAll("-", "")}`;
      const session: CheckoutSnapshot = {
        id,
        status: "open",
        paymentStatus: "unpaid",
        livemode: config.mode === "live",
        mode: "payment",
        amountTotal: input.amountCents,
        currency: "eur",
        url: `https://checkout.stripe.com/c/pay/${id}`,
        createdAt: Math.floor(Date.now() / 1000),
        expiresAt: input.expiresAt,
        clientReferenceId: input.orderCode,
        metadata: { ...input.metadata },
        paymentIntentId: null,
        paymentIntentStatus: null,
        feeCents: null,
        netCents: null,
      };
      fake.sessions.set(id, session);
      byKey.set(input.idempotencyKey, id);
      return { ...session };
    },

    async retrieveCheckoutSession(sessionId) {
      const session = fake.sessions.get(sessionId);
      if (!session) throw new StripeGatewayError("not_found", "Stripe no encuentra esa sesión de pago.");
      return { ...session };
    },

    async expireCheckoutSession(sessionId) {
      const session = fake.sessions.get(sessionId);
      if (!session) throw new StripeGatewayError("not_found", "Stripe no encuentra esa sesión de pago.");
      if (session.status !== "open") throw new StripeGatewayError("invalid_state", "Stripe no ha aceptado la operación en el estado actual de la sesión.");
      return fake.patch(sessionId, { status: "expired", url: null });
    },

    async listRefunds(paymentIntentId) {
      return fake.refunds.filter((refund) => refund.paymentIntentId === paymentIntentId).map((refund) => ({ ...refund }));
    },

    async verifyConnection() {},

    verifyEvent: (rawBody, signature) => verifyStripeSignature(rawBody, signature, config.webhookSecret),

    patch(sessionId, patch) {
      const session = { ...fake.sessions.get(sessionId)!, ...patch };
      fake.sessions.set(sessionId, session);
      return { ...session };
    },

    pay(sessionId, patch = {}) {
      const session = fake.sessions.get(sessionId)!;
      const amount = session.amountTotal ?? 0;
      const fee = Math.round(amount * 0.015) + 25;
      return fake.patch(sessionId, {
        status: "complete",
        paymentStatus: "paid",
        url: null,
        paymentIntentId: session.paymentIntentId ?? `pi_fake_${sessionId}`,
        paymentIntentStatus: "succeeded",
        feeCents: fee,
        netCents: amount - fee,
        ...patch,
      });
    },

    processing(sessionId) {
      return fake.patch(sessionId, { status: "complete", paymentStatus: "unpaid", url: null, paymentIntentId: `pi_fake_${sessionId}`, paymentIntentStatus: "processing" });
    },

    failAsync(sessionId) {
      return fake.patch(sessionId, { status: "complete", paymentStatus: "unpaid", url: null, paymentIntentId: `pi_fake_${sessionId}`, paymentIntentStatus: "requires_payment_method" });
    },

    expireNow(sessionId) {
      return fake.patch(sessionId, { status: "expired", url: null });
    },

    refund(paymentIntentId, amount) {
      const refund: RefundSnapshot = { id: `re_fake_${randomUUID().replaceAll("-", "")}`, amount, currency: "eur", status: "succeeded", paymentIntentId };
      fake.refunds.push(refund);
      return refund;
    },
  };
  return fake;
}

/** Builds a webhook body signed with the real Stripe scheme, as Stripe would send it. */
export function signedEvent(
  webhookSecret: string,
  event: { id: string; type: string; livemode: boolean; object: Record<string, unknown> },
  options: { timestamp?: number } = {},
): { body: string; signature: string } {
  const body = JSON.stringify({ id: event.id, object: "event", type: event.type, livemode: event.livemode, created: Math.floor(Date.now() / 1000), data: { object: event.object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: webhookSecret, timestamp: options.timestamp });
  return { body, signature };
}
