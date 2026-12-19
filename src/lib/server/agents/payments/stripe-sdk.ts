// Stripe SDK adapter (official stripe-node). Server only: the secret key is used here and nowhere else.
// Errors are mapped to StripeGatewayError with fixed messages so no Stripe payload or key reaches logs or clients.
import Stripe from "stripe";
import type { ReadyStripeConfig } from "@/lib/server/agents/payments/stripe-config";
import {
  StripeGatewayError,
  StripeSignatureError,
  type CheckoutSnapshot,
  type RefundSnapshot,
  type StripeGateway,
  type VerifiedStripeEvent,
} from "@/lib/server/agents/payments/stripe-gateway";

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === "string" ? value : value.id;

function snapshot(session: Stripe.Checkout.Session): CheckoutSnapshot {
  const intent = typeof session.payment_intent === "object" ? session.payment_intent : null;
  const charge = intent && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const balance = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(session.metadata ?? {})) if (typeof value === "string") metadata[key] = value;
  return {
    id: session.id,
    status: (session.status ?? "open") as CheckoutSnapshot["status"],
    paymentStatus: session.payment_status as CheckoutSnapshot["paymentStatus"],
    livemode: session.livemode,
    mode: session.mode,
    amountTotal: session.amount_total ?? null,
    currency: session.currency ?? null,
    url: session.url ?? null,
    createdAt: session.created,
    expiresAt: session.expires_at,
    clientReferenceId: session.client_reference_id ?? null,
    metadata,
    paymentIntentId: idOf(session.payment_intent),
    paymentIntentStatus: intent?.status ?? null,
    feeCents: balance ? balance.fee : null,
    netCents: balance ? balance.net : null,
  };
}

function mapError(error: unknown): never {
  if (error instanceof Stripe.errors.StripeAuthenticationError || error instanceof Stripe.errors.StripePermissionError) {
    throw new StripeGatewayError("authentication", "Stripe ha rechazado la clave configurada o le faltan permisos.");
  }
  if (error instanceof Stripe.errors.StripeInvalidRequestError) {
    if (error.statusCode === 404) throw new StripeGatewayError("not_found", "Stripe no encuentra esa sesión de pago.");
    throw new StripeGatewayError("invalid_state", "Stripe no ha aceptado la operación en el estado actual de la sesión.");
  }
  throw new StripeGatewayError("request_failed", "No se ha podido contactar con Stripe. Inténtalo de nuevo en unos minutos.");
}

/** Real Stripe-Signature verification (HMAC over the raw body, default 5-minute tolerance). Shared with the test fake. */
export async function verifyStripeSignature(rawBody: string, signature: string, webhookSecret: string): Promise<VerifiedStripeEvent> {
  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
  } catch {
    throw new StripeSignatureError();
  }
  const object = event.data.object as unknown as { id?: string; payment_intent?: string | { id: string } | null };
  return {
    id: event.id,
    type: event.type,
    livemode: event.livemode,
    objectId: typeof object.id === "string" ? object.id : "",
    paymentIntentId: event.type.startsWith("charge.") ? idOf(object.payment_intent) : null,
  };
}

export function createSdkGateway(config: ReadyStripeConfig): StripeGateway {
  const stripe = new Stripe(config.secretKey, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: "discreativo-agents" } });

  return {
    async createCheckoutSession(input) {
      try {
        const session = await stripe.checkout.sessions.create(
          {
            mode: "payment",
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: "eur",
                  unit_amount: input.amountCents,
                  product_data: { name: input.productName, description: input.description },
                },
              },
            ],
            client_reference_id: input.orderCode,
            metadata: input.metadata,
            payment_intent_data: { metadata: input.metadata, description: input.description },
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
            expires_at: input.expiresAt,
            locale: "es",
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return snapshot(session);
      } catch (error) {
        mapError(error);
      }
    },

    async retrieveCheckoutSession(sessionId) {
      try {
        return snapshot(await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge.balance_transaction"] }));
      } catch (error) {
        mapError(error);
      }
    },

    async expireCheckoutSession(sessionId) {
      try {
        return snapshot(await stripe.checkout.sessions.expire(sessionId));
      } catch (error) {
        mapError(error);
      }
    },

    async listRefunds(paymentIntentId) {
      try {
        const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
        return refunds.data.map((refund): RefundSnapshot => ({
          id: refund.id,
          amount: refund.amount,
          currency: refund.currency,
          status: refund.status ?? "pending",
          paymentIntentId: idOf(refund.payment_intent),
        }));
      } catch (error) {
        mapError(error);
      }
    },

    async verifyConnection() {
      try {
        await stripe.checkout.sessions.list({ limit: 1 });
      } catch (error) {
        mapError(error);
      }
    },

    verifyEvent: (rawBody, signature) => verifyStripeSignature(rawBody, signature, config.webhookSecret),
  };
}
