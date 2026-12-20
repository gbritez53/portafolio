// Stripe webhook processing. The route hands over the raw body and the Stripe-Signature header; nothing is read
// before the signature is verified. Each checkout event only says "look at this session": the session is then
// re-read from the Stripe API, so repeated, concurrent or out-of-order events cannot change the outcome.
import { getTurso } from "@/lib/turso";
import { nowIso } from "@/lib/server/agents/api";
import { applySnapshot, findCheckoutByPaymentIntent, findCheckoutBySession, syncRefunds } from "@/lib/server/agents/payments/checkout";
import { readStripeConfig } from "@/lib/server/agents/payments/stripe-config";
import { getStripeGateway, StripeGatewayError, StripeSignatureError, type StripeGateway, type VerifiedStripeEvent } from "@/lib/server/agents/payments/stripe-gateway";

export const HANDLED_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.refunded",
]);

export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

async function process(event: VerifiedStripeEvent, gateway: StripeGateway): Promise<string> {
  if (event.type.startsWith("checkout.session.")) {
    const record = await findCheckoutBySession(event.objectId);
    if (!record) return "unknown_session";
    const updated = await applySnapshot(record, await gateway.retrieveCheckoutSession(event.objectId), "webhook");
    // A refund can be delivered before the payment is confirmed (it found no payment then): pick it up now.
    if (updated.status === "paid") await syncRefunds(updated, gateway, "webhook");
    return updated.status;
  }
  // charge.refunded
  if (!event.paymentIntentId) return "no_payment_intent";
  let record = await findCheckoutByPaymentIntent(event.paymentIntentId);
  if (!record) return "unknown_payment";
  if (record.status !== "paid" && record.stripeSessionId) {
    record = await applySnapshot(record, await gateway.retrieveCheckoutSession(record.stripeSessionId), "webhook");
  }
  return `refunds:${await syncRefunds(record, gateway, "webhook")}`;
}

export async function handleStripeWebhook(rawBody: string, signature: string | null): Promise<WebhookResult> {
  const config = readStripeConfig();
  // Not configured: 503 makes Stripe retry later instead of losing the event.
  if (config.status !== "ready") return { status: 503, body: { error: "Stripe no está configurado en este servidor." } };
  if (!signature) return { status: 400, body: { error: "Falta la firma de Stripe." } };

  const gateway = await getStripeGateway(config);
  let event: VerifiedStripeEvent;
  try {
    event = await gateway.verifyEvent(rawBody, signature);
  } catch (error) {
    if (error instanceof StripeSignatureError) return { status: 400, body: { error: "Firma de Stripe no válida." } };
    throw error;
  }

  if (event.livemode !== (config.mode === "live")) return { status: 200, body: { received: true, ignored: "mode_mismatch" } };
  if (!HANDLED_EVENTS.has(event.type)) return { status: 200, body: { received: true, ignored: "unhandled_type" } };

  const database = await getTurso();
  await database.execute({
    sql: `INSERT INTO agent_stripe_events (event_id, type, livemode, object_id, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    args: [event.id, event.type, event.livemode ? 1 : 0, event.objectId, nowIso()],
  });
  const seen = await database.execute({ sql: "SELECT processed_at FROM agent_stripe_events WHERE event_id = ?", args: [event.id] });
  if (seen.rows[0]?.processed_at) return { status: 200, body: { received: true, duplicate: true } };

  try {
    const outcome = await process(event, gateway);
    await database.execute({
      sql: "UPDATE agent_stripe_events SET processed_at = COALESCE(processed_at, ?), outcome = ? WHERE event_id = ?",
      args: [nowIso(), outcome, event.id],
    });
    return { status: 200, body: { received: true } };
  } catch (error) {
    // processed_at stays NULL: Stripe retries and every step above is idempotent. Only safe identifiers are logged.
    const code = error instanceof StripeGatewayError ? error.code : error instanceof Error ? error.name : "unknown";
    console.error(`Stripe webhook ${event.type} ${event.id} failed: ${code}`);
    return { status: 500, body: { error: "No se ha podido procesar el evento. Stripe lo reintentará." } };
  }
}
