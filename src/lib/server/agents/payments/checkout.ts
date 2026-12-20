// Stripe Checkout links of agent orders: creation, reuse, renewal, synchronisation with Stripe and refunds.
//
// Invariants:
// - The amount always comes from agent_orders.amount_cents (copied from the accepted quote); the client never sends it.
// - At most one active link per order (partial unique index on creating/open/processing).
// - Only the Stripe API decides a payment: every sync re-reads the session with the secret key (never a page visit).
// - The payment row id is the checkout row id, so repeated or concurrent events never create a second payment, and
//   the one-confirmed-payment-per-order index turns a late Stripe payment after a manual one into a review case.
// - Test-mode payments are stored as provider 'simulated' (simulated = 1): they never count as real income.
import { randomUUID } from "node:crypto";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { checkLinkEligibility, checkLinkMode } from "@/lib/agents/checkout";
import { activityStatement } from "@/lib/server/agents/activity";
import { PAYMENT_CONFIRMATION_LABELS, stripeConfirmedBy, type StripeChannel } from "@/lib/agents/payment-origin";
import { nowIso } from "@/lib/server/agents/api";
import { currentEnvironment, ENVIRONMENT_UNVERIFIED_MESSAGE } from "@/lib/server/environment";
import { currentCheckout, loadCheckouts, loadOrders, loadQuotes } from "@/lib/server/agents/queries";
import { rowToCheckout, type CheckoutRecord } from "@/lib/server/agents/rows";
import { readStripeConfig, type ReadyStripeConfig } from "@/lib/server/agents/payments/stripe-config";
import { getStripeGateway, StripeGatewayError, type CheckoutSnapshot, type StripeGateway } from "@/lib/server/agents/payments/stripe-gateway";
import type { CheckoutSessionStatus, Order } from "@/types/agents";

/** Stripe accepts 30 minutes to 24 hours; a small margin keeps the request valid whatever the clock skew. */
export const LINK_LIFETIME_SECONDS = 23 * 60 * 60 + 50 * 60;
/** An open link that expires sooner than this is replaced instead of reused. */
const REUSE_MARGIN_MS = 10 * 60 * 1000;
/** A 'creating' row older than this belongs to a request that died: it is resumed with the same idempotency key. */
const STALE_CREATING_MS = 60 * 1000;
const RESUMABLE_CREATING_MS = 60 * 60 * 1000;

const ACTIVE: CheckoutSessionStatus[] = ["creating", "open", "processing"];

export type Failure = { ok: false; status: number; code: string; error: string };
export type LinkResult = { ok: true; record: CheckoutRecord; created: boolean } | Failure;

const failure = (status: number, code: string, error: string): Failure => ({ ok: false, status, code, error });

export const REVIEW_REASONS: Record<string, string> = {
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

interface Stripe {
  config: ReadyStripeConfig;
  gateway: StripeGateway;
}

/** The configured Stripe for this server, or the failure to return. Never says which variable is wrong to the agent. */
export async function connectStripe(): Promise<Stripe | Failure> {
  const config = readStripeConfig();
  if (config.status !== "ready") return failure(503, "stripe_unavailable", "Los cobros con Stripe no están disponibles ahora mismo. Pide ayuda a Gabriel.");
  return { config, gateway: await getStripeGateway(config) };
}

const isFailure = (value: unknown): value is Failure => typeof value === "object" && value !== null && (value as Failure).ok === false;

async function getCheckout(id: string): Promise<CheckoutRecord> {
  const result = await (await getTurso()).execute({ sql: "SELECT * FROM agent_checkout_sessions WHERE id = ?", args: [id] });
  return rowToCheckout(result.rows[0]);
}

async function activeCheckout(orderId: string): Promise<CheckoutRecord | null> {
  const result = await (await getTurso()).execute({
    sql: `SELECT * FROM agent_checkout_sessions WHERE order_id = ? AND status IN ('creating', 'open', 'processing')`,
    args: [orderId],
  });
  return result.rows[0] ? rowToCheckout(result.rows[0]) : null;
}

export async function findCheckoutBySession(sessionId: string): Promise<CheckoutRecord | null> {
  const result = await (await getTurso()).execute({ sql: "SELECT * FROM agent_checkout_sessions WHERE stripe_session_id = ?", args: [sessionId] });
  return result.rows[0] ? rowToCheckout(result.rows[0]) : null;
}

export async function findCheckoutByPaymentIntent(paymentIntentId: string): Promise<CheckoutRecord | null> {
  const result = await (await getTurso()).execute({
    sql: "SELECT * FROM agent_checkout_sessions WHERE payment_intent_id = ? ORDER BY created_at DESC LIMIT 1",
    args: [paymentIntentId],
  });
  return result.rows[0] ? rowToCheckout(result.rows[0]) : null;
}

async function orderOf(record: CheckoutRecord): Promise<Order> {
  const [order] = await loadOrders({ agentId: record.agentId }, { id: record.orderId });
  return order;
}

const evidence = (record: CheckoutRecord) => (record.livemode ? "Stripe Checkout" : "Stripe Checkout en modo prueba: no cuenta como ingreso real.");
/** Evidence of a confirmed Stripe row: the link mode plus the channel that found it (webhook or a query to Stripe). */
const confirmedEvidence = (record: CheckoutRecord, channel: StripeChannel) =>
  `${record.livemode ? `${evidence(record)}.` : evidence(record)} ${PAYMENT_CONFIRMATION_LABELS[channel]}.`;
const isoFromUnix = (seconds: number) => new Date(seconds * 1000).toISOString();

/**
 * Moves a link to `to` only from one of `from`, with its activity row in the same batch. Entering an active status
 * uses UPDATE OR IGNORE: if another link of the order is active, the row is sent to review instead.
 */
async function transition(
  record: CheckoutRecord,
  from: CheckoutSessionStatus[],
  to: CheckoutSessionStatus,
  extra: { paymentIntentId?: string | null; reviewReason?: string; clearUrl?: boolean },
  activity: { action: string; result: string; actor?: "system" | "owner"; actorId?: string } | null,
): Promise<CheckoutRecord> {
  if (!from.includes(record.status)) return record;
  const order = await orderOf(record);
  const verb = ACTIVE.includes(to) ? "UPDATE OR IGNORE" : "UPDATE";
  const statements = [
    {
      sql: `${verb} agent_checkout_sessions SET status = ?, payment_intent_id = COALESCE(?, payment_intent_id), review_reason = COALESCE(?, review_reason),
          url = CASE WHEN ? THEN '' ELSE url END, completed_at = CASE WHEN ? IN ('paid', 'failed', 'processing') THEN COALESCE(completed_at, ?) ELSE completed_at END,
          updated_at = ?
        WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
      args: [to, extra.paymentIntentId ?? null, extra.reviewReason ?? null, extra.clearUrl ? 1 : 0, to, nowIso(), nowIso(), record.id, ...from],
    },
  ];
  if (activity) {
    statements.push(activityStatement({
      agentId: record.agentId, actor: activity.actor ?? "system", actorId: activity.actorId ?? "stripe", source: "server", action: activity.action,
      entityType: "order", entityId: record.orderId, result: activity.result, summary: `${order.code} · ${formatEuros(record.amountCents)}`,
      evidenceText: evidence(record),
    }, { onlyIfChanged: true }).statement as (typeof statements)[number]);
  }
  const results = await (await getTurso()).batch(statements, "write");
  if (results[0].rowsAffected === 0 && ACTIVE.includes(to) && from.includes(record.status)) {
    const current = await getCheckout(record.id);
    if (current.status === record.status) return markReview(current, "concurrent_session");
  }
  return getCheckout(record.id);
}

/**
 * A link created in the other Stripe mode (test vs live) cannot be reached with the current key and its events are
 * ignored, so it is closed here without calling Stripe. Test money never counts, and a live link cannot exist
 * outside production.
 */
const isForeignMode = (record: CheckoutRecord, config: ReadyStripeConfig) => record.livemode !== (config.mode === "live");
function closeForeignModeLink(record: CheckoutRecord): Promise<CheckoutRecord> {
  return transition(record, ACTIVE, "canceled", { clearUrl: true }, {
    action: "payment_link.canceled", result: "Enlace de pago anulado: se creó en el otro modo de Stripe",
  });
}

/** Expires a session; if Stripe refuses because it already finished, returns its current state; "gone" if Stripe does not know it. */
async function expireOrRead(gateway: StripeGateway, sessionId: string): Promise<{ expired: boolean; snapshot: CheckoutSnapshot | null }> {
  try {
    return { expired: true, snapshot: await gateway.expireCheckoutSession(sessionId) };
  } catch (error) {
    if (error instanceof StripeGatewayError && error.code === "invalid_state") return { expired: false, snapshot: await gateway.retrieveCheckoutSession(sessionId) };
    if (error instanceof StripeGatewayError && error.code === "not_found") return { expired: true, snapshot: null };
    throw error;
  }
}

async function markReview(record: CheckoutRecord, reason: keyof typeof REVIEW_REASONS): Promise<CheckoutRecord> {
  return transition(record, ["creating", "open", "processing", "expired", "canceled", "failed"], "needs_review", { reviewReason: reason, clearUrl: true }, {
    action: reason === "duplicate_payment" ? "payment.duplicate" : "payment.review_required",
    result: REVIEW_REASONS[reason],
  });
}

/** Records the confirmed payment once; a payment that collides with another confirmed one becomes a review case. */
async function confirm(record: CheckoutRecord, snapshot: CheckoutSnapshot, channel: StripeChannel): Promise<CheckoutRecord> {
  const order = await orderOf(record);
  if (snapshot.amountTotal !== record.amountCents || order.amountCents !== record.amountCents) return markReview(record, "amount_mismatch");
  if (snapshot.currency !== "eur") return markReview(record, "currency_mismatch");
  if (!snapshot.paymentIntentId) return markReview(record, "missing_payment_intent");
  // D9: a test payment never reaches a real order, nor real money a test order (only links from before the rule).
  if (record.livemode === order.sandbox) return markReview(record, "order_mode_mismatch");
  if (record.status === "needs_review") return record;

  const provider = record.livemode ? "stripe" : "simulated";
  const providerRef = record.livemode ? snapshot.paymentIntentId : `stripe_test:${snapshot.paymentIntentId}`;
  const now = nowIso();
  const activity = activityStatement({
    agentId: record.agentId, actor: "system", actorId: "stripe", source: "server",
    action: record.livemode ? "payment.confirmed" : "payment.simulated", entityType: "order", entityId: record.orderId,
    result: record.livemode ? "Cobrado con Stripe" : "Cobro de prueba con Stripe", summary: `${order.code} · ${formatEuros(record.amountCents)}`,
    evidenceText: confirmedEvidence(record, channel),
  }, { onlyIfChanged: true });
  const results = await (await getTurso()).batch([
    {
      sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, commission_cents, status, simulated,
          note, confirmed_by, confirmed_at, created_at)
        VALUES (?, ?, ?, ?, ?, 'payment', ?, 0, 'confirmed', ?, '', ?, ?, ?)
        ON CONFLICT DO NOTHING`,
      args: [record.id, record.orderId, record.agentId, provider, providerRef, record.amountCents, record.livemode ? 0 : 1, stripeConfirmedBy(channel), now, now],
    },
    activity.statement,
    {
      sql: `UPDATE agent_checkout_sessions SET status = 'paid', payment_id = ?, payment_intent_id = ?, fee_cents = COALESCE(?, fee_cents),
          net_cents = COALESCE(?, net_cents), url = '', completed_at = COALESCE(completed_at, ?), updated_at = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM agent_payments WHERE id = ? AND kind = 'payment' AND status = 'confirmed')`,
      args: [record.id, snapshot.paymentIntentId, snapshot.feeCents, snapshot.netCents, now, now, record.id, record.id],
    },
  ], "write");
  if (results[2].rowsAffected === 1) return getCheckout(record.id);
  // The order already had another confirmed payment (manual, or a previous link): Stripe charged twice.
  await (await getTurso()).execute({
    sql: "UPDATE agent_checkout_sessions SET payment_intent_id = ?, fee_cents = COALESCE(?, fee_cents), net_cents = COALESCE(?, net_cents) WHERE id = ?",
    args: [snapshot.paymentIntentId, snapshot.feeCents, snapshot.netCents, record.id],
  });
  return markReview(await getCheckout(record.id), "duplicate_payment");
}

/**
 * Applies the current state of a session as read from the Stripe API. Out-of-order or repeated events are harmless
 * because the decision never depends on the event payload, only on this fresh snapshot and on guarded transitions.
 * `channel` only records how the snapshot was reached (a webhook, or a query to Stripe); it never changes the decision.
 */
export async function applySnapshot(record: CheckoutRecord, snapshot: CheckoutSnapshot, channel: StripeChannel): Promise<CheckoutRecord> {
  const identity =
    snapshot.id === record.stripeSessionId &&
    snapshot.metadata.checkout_id === record.id &&
    snapshot.metadata.order_id === record.orderId &&
    snapshot.livemode === record.livemode &&
    snapshot.mode === "payment";
  if (!identity) return markReview(record, "identity_mismatch");
  if (record.status === "paid") {
    if (record.feeCents === null && snapshot.feeCents !== null) {
      await (await getTurso()).execute({
        sql: "UPDATE agent_checkout_sessions SET fee_cents = ?, net_cents = ? WHERE id = ? AND fee_cents IS NULL",
        args: [snapshot.feeCents, snapshot.netCents, record.id],
      });
      return getCheckout(record.id);
    }
    return record;
  }

  switch (snapshot.status) {
    case "open":
      return record;
    case "expired":
      return transition(record, ["creating", "open"], "expired", { clearUrl: true }, { action: "payment_link.expired", result: "Enlace caducado" });
    case "complete": {
      if (snapshot.paymentStatus === "paid") return confirm(record, snapshot, channel);
      if (snapshot.paymentStatus === "no_payment_required") return markReview(record, "no_payment_required");
      const failed = snapshot.paymentIntentStatus === "requires_payment_method" || snapshot.paymentIntentStatus === "canceled";
      return failed
        ? transition(record, ["open", "processing", "expired", "canceled"], "failed", { paymentIntentId: snapshot.paymentIntentId, clearUrl: true }, { action: "payment.failed", result: "Pago fallido" })
        : transition(record, ["open", "expired", "canceled"], "processing", { paymentIntentId: snapshot.paymentIntentId, clearUrl: true }, { action: "payment.processing", result: "Procesando pago" });
    }
  }
}

/** Records every succeeded Stripe refund of a paid link once (UNIQUE provider/provider_ref), never above what was paid. */
export async function syncRefunds(record: CheckoutRecord, gateway: StripeGateway, channel: StripeChannel): Promise<number> {
  if (record.status !== "paid" || !record.paymentIntentId || !record.paymentId) return 0;
  const refunds = (await gateway.listRefunds(record.paymentIntentId)).filter((refund) => refund.status === "succeeded" && refund.currency === "eur" && refund.amount > 0);
  if (refunds.length === 0) return 0;
  const order = await orderOf(record);
  const provider = record.livemode ? "stripe" : "simulated";
  const simulated = record.livemode ? 0 : 1;
  const database = await getTurso();
  let recorded = 0;
  for (const refund of refunds) {
    const providerRef = record.livemode ? refund.id : `stripe_test:${refund.id}`;
    const activity = activityStatement({
      agentId: record.agentId, actor: "system", actorId: "stripe", source: "server", action: "payment.refunded", entityType: "order",
      entityId: record.orderId, result: "Devolución registrada en Stripe", summary: `${order.code} · ${formatEuros(refund.amount)}`, evidenceText: confirmedEvidence(record, channel),
    }, { onlyIfChanged: true });
    const now = nowIso();
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, commission_cents, status, simulated,
            note, confirmed_by, confirmed_at, created_at)
          SELECT ?, ?, ?, ?, ?, 'refund', ?, 0, 'confirmed', ?, '', ?, ?, ?
          WHERE (SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_cents ELSE amount_cents END), 0)
            FROM agent_payments WHERE order_id = ? AND status = 'confirmed' AND simulated = ?) >= ?
          ON CONFLICT DO NOTHING`,
        args: [randomUUID(), record.orderId, record.agentId, provider, providerRef, refund.amount, simulated, stripeConfirmedBy(channel), now, now, record.orderId, simulated, refund.amount],
      },
      activity.statement,
    ], "write");
    recorded += results[0].rowsAffected;
  }
  return recorded;
}

/** Creates the Stripe session for a claimed 'creating' row and opens it. */
async function createAndOpen(record: CheckoutRecord, order: Order, stripe: Stripe): Promise<LinkResult> {
  const { config, gateway } = stripe;
  const productName = (order.service.trim() || "Servicio de Diseño Creativo").slice(0, 120);
  let session: CheckoutSnapshot;
  try {
    session = await gateway.createCheckoutSession({
      amountCents: record.amountCents,
      productName,
      description: `Pedido ${order.code} · Diseño Creativo`,
      orderCode: order.code,
      metadata: { checkout_id: record.id, order_id: order.id, order_code: order.code },
      successUrl: `${config.siteUrl}/pago/exito?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${config.siteUrl}/pago/cancelado`,
      // Derived from the row so a resumed request sends identical parameters under the same idempotency key.
      expiresAt: Math.floor(Date.parse(record.createdAt) / 1000) + LINK_LIFETIME_SECONDS,
      idempotencyKey: `agent-checkout:${record.id}`,
    });
  } catch (error) {
    await (await getTurso()).execute({
      sql: "UPDATE agent_checkout_sessions SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'creating'",
      args: [nowIso(), record.id],
    });
    return failure(502, "stripe_error", error instanceof StripeGatewayError ? error.message : "No se ha podido crear el enlace de pago.");
  }

  if (session.amountTotal !== record.amountCents || session.currency !== "eur" || session.livemode !== record.livemode || !session.url) {
    await gateway.expireCheckoutSession(session.id).catch(() => undefined);
    await markReview(record, "create_mismatch");
    return failure(502, "stripe_error", "Stripe ha devuelto una sesión que no coincide con el pedido. Gabriel lo revisará.");
  }

  const activity = activityStatement({
    agentId: record.agentId, actor: "agent", source: "agent", action: "payment_link.created", entityType: "order", entityId: order.id,
    result: "Enlace de pago generado", summary: `${order.code} · ${formatEuros(record.amountCents)}`,
    evidenceText: record.livemode ? "Stripe Checkout" : "Stripe Checkout (modo prueba)",
  }, { onlyIfChanged: true });
  const results = await (await getTurso()).batch([
    {
      sql: `UPDATE agent_checkout_sessions SET status = 'open', stripe_session_id = ?, url = ?, expires_at = ?, updated_at = ?
        WHERE id = ? AND status = 'creating'`,
      args: [session.id, session.url, isoFromUnix(session.expiresAt), nowIso(), record.id],
    },
    activity.statement,
  ], "write");
  if (results[0].rowsAffected !== 1) {
    // Cancelled meanwhile (Gabriel recorded the payment another way): the new session must not stay payable.
    await gateway.expireCheckoutSession(session.id).catch(() => undefined);
    return failure(409, "link_canceled", "El pedido ha cambiado mientras se creaba el enlace. Actualiza el panel.");
  }
  return { ok: true, record: await getCheckout(record.id), created: true };
}

/** Generate (or reuse, or renew) the payment link of one of the agent's orders. */
export async function generatePaymentLink(agentId: string, orderId: string): Promise<LinkResult> {
  // Also refused by the agent API guard; repeated here so no caller can create a link in an unverified environment.
  if (currentEnvironment().name === "unknown") return failure(503, "environment_unverified", ENVIRONMENT_UNVERIFIED_MESSAGE);
  const stripe = await connectStripe();
  if (isFailure(stripe)) return stripe;
  const [order] = await loadOrders({ agentId }, { id: orderId });
  if (!order) return failure(404, "not_found", "No existe ese pedido.");
  const [quote] = await loadQuotes({ agentId }, { id: order.quoteId });
  if (!quote) return failure(409, "quote_not_accepted", "El presupuesto de este pedido no está aceptado.");
  const rule = checkLinkEligibility(order, quote);
  if (!rule.ok) return failure(409, rule.code, rule.error);
  const mode = checkLinkMode(order, stripe.config.mode);
  if (!mode.ok) return failure(409, mode.code, mode.error);

  let active = await activeCheckout(order.id);
  if (active && isForeignMode(active, stripe.config)) {
    await closeForeignModeLink(active);
    active = null;
  }
  if (active?.status === "open") {
    const expires = active.expiresAt ? Date.parse(active.expiresAt) : 0;
    if (expires - Date.now() > REUSE_MARGIN_MS) return { ok: true, record: active, created: false };
    // About to expire: close it in Stripe first so two payable sessions never coexist.
    try {
      if (active.stripeSessionId) {
        const { snapshot } = await expireOrRead(stripe.gateway, active.stripeSessionId);
        // Stripe no longer knows the session (null): nobody can pay it, so it is closed here.
        active = snapshot
          ? await applySnapshot(active, snapshot, "sync")
          : await transition(active, ["open"], "expired", { clearUrl: true }, { action: "payment_link.expired", result: "Enlace caducado" });
      }
    } catch (error) {
      return failure(502, "stripe_error", error instanceof StripeGatewayError ? error.message : "No se ha podido contactar con Stripe.");
    }
    if (active.status === "paid") return failure(409, "already_paid", "Este pedido ya está cobrado.");
    active = ACTIVE.includes(active.status) ? await activeCheckout(order.id) : null;
  }
  if (active?.status === "processing") {
    return failure(409, "payment_processing", "El cliente ya ha iniciado el pago. Espera a que Stripe lo confirme antes de generar otro enlace.");
  }
  if (active?.status === "creating") {
    const age = Date.now() - Date.parse(active.createdAt);
    if (age < STALE_CREATING_MS) return failure(409, "link_in_progress", "Ya se está generando un enlace para este pedido. Inténtalo de nuevo en unos segundos.");
    if (age < RESUMABLE_CREATING_MS && active.livemode === (stripe.config.mode === "live")) return createAndOpen(active, order, stripe);
    await (await getTurso()).execute({
      sql: "UPDATE agent_checkout_sessions SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'creating'",
      args: [nowIso(), active.id],
    });
  } else if (active) {
    return { ok: true, record: active, created: false };
  }

  const now = nowIso();
  const id = randomUUID();
  const claimed = await (await getTurso()).execute({
    sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, created_at, updated_at)
      SELECT ?, ?, ?, ?, amount_cents, 'eur', 'creating', ?, ? FROM agent_orders WHERE id = ? AND agent_id = ? AND amount_cents > 0
      ON CONFLICT DO NOTHING`,
    args: [id, order.id, agentId, stripe.config.mode === "live" ? 1 : 0, now, now, order.id, agentId],
  });
  if (claimed.rowsAffected !== 1) {
    const other = await activeCheckout(order.id);
    if (other?.status === "open") return { ok: true, record: other, created: false };
    return failure(409, "link_in_progress", "Ya se está generando un enlace para este pedido. Inténtalo de nuevo en unos segundos.");
  }
  // The order could have been paid between the eligibility check and the claim.
  const [fresh] = await loadOrders({ agentId }, { id: order.id });
  if (fresh.paymentStatus !== "unpaid" || fresh.workStatus === "cancelled") {
    await (await getTurso()).execute({ sql: "UPDATE agent_checkout_sessions SET status = 'canceled', updated_at = ? WHERE id = ?", args: [nowIso(), id] });
    return failure(409, "already_paid", "Este pedido ya está cobrado.");
  }
  return createAndOpen(await getCheckout(id), fresh, stripe);
}

/** "Consultar estado del pago": re-reads the latest link from Stripe and applies it (and its refunds). */
export async function refreshPaymentLink(agentId: string, orderId: string): Promise<LinkResult> {
  const stripe = await connectStripe();
  if (isFailure(stripe)) return stripe;
  const latest = currentCheckout(await loadCheckouts({ agentId }, { orderId }));
  if (!latest) return failure(404, "no_link", "Este pedido todavía no tiene enlace de pago.");
  if (isForeignMode(latest, stripe.config)) {
    return { ok: true, record: ACTIVE.includes(latest.status) ? await closeForeignModeLink(latest) : latest, created: false };
  }
  return refreshRecord(latest, stripe.gateway);
}

export async function refreshRecord(latest: CheckoutRecord, gateway: StripeGateway): Promise<LinkResult> {
  if (!latest.stripeSessionId) return { ok: true, record: latest, created: false };
  try {
    const record = await applySnapshot(latest, await gateway.retrieveCheckoutSession(latest.stripeSessionId), "sync");
    await syncRefunds(record, gateway, "sync");
    return { ok: true, record, created: false };
  } catch (error) {
    return failure(502, "stripe_error", error instanceof StripeGatewayError ? error.message : "No se ha podido contactar con Stripe.");
  }
}

/** Vera copied the link: from now on the order shows "Esperando pago". Idempotent. */
export async function markLinkShared(agentId: string, orderId: string): Promise<LinkResult> {
  const latest = currentCheckout(await loadCheckouts({ agentId }, { orderId }));
  if (!latest || latest.status !== "open") return failure(409, "no_open_link", "Este pedido no tiene un enlace de pago abierto.");
  if (latest.sharedAt) return { ok: true, record: latest, created: false };
  const order = await orderOf(latest);
  const activity = activityStatement({
    agentId, actor: "agent", source: "agent", action: "payment_link.shared", entityType: "order", entityId: orderId,
    result: "Enlace de pago copiado para el cliente", summary: `${order.code} · ${formatEuros(latest.amountCents)}`,
  }, { onlyIfChanged: true });
  await (await getTurso()).batch([
    { sql: "UPDATE agent_checkout_sessions SET shared_at = ?, updated_at = ? WHERE id = ? AND status = 'open' AND shared_at IS NULL", args: [nowIso(), nowIso(), latest.id] },
    activity.statement,
  ], "write");
  return { ok: true, record: await getCheckout(latest.id), created: false };
}

/**
 * Before Gabriel records a manual (or simulated) payment: close the order's open Stripe link so the customer cannot
 * pay twice. A payment Stripe is still processing blocks the manual one.
 */
export async function releaseLinksForManualPayment(orderId: string, ownerUserId: string): Promise<{ ok: true } | Failure> {
  const active = await activeCheckout(orderId);
  if (!active) return { ok: true };
  const config = readStripeConfig();
  if (config.status === "ready" && isForeignMode(active, config)) {
    await closeForeignModeLink(active);
    return { ok: true };
  }
  if (active.status === "processing") {
    return failure(409, "stripe_processing", "Hay un pago de Stripe en proceso para este pedido. Espera a que Stripe lo confirme o lo rechace antes de registrar otro cobro.");
  }
  const cancel = (record: CheckoutRecord) =>
    transition(record, ["creating", "open"], "canceled", { clearUrl: true }, {
      action: "payment_link.canceled", result: "Enlace de pago anulado: Gabriel registra el cobro", actor: "owner", actorId: ownerUserId,
    });
  if (active.status === "creating" || !active.stripeSessionId) {
    await cancel(active);
    return { ok: true };
  }
  if (config.status !== "ready") {
    // Stripe cannot be reached with this configuration: the link is closed here; a late payment becomes a review case.
    await cancel(active);
    return { ok: true };
  }
  const gateway = await getStripeGateway(config);
  let result: Awaited<ReturnType<typeof expireOrRead>>;
  try {
    result = await expireOrRead(gateway, active.stripeSessionId);
  } catch {
    return failure(502, "stripe_error", "No se ha podido anular el enlace de Stripe de este pedido. Inténtalo de nuevo.");
  }
  // Expired now, or unknown to Stripe (nobody can pay it): close it here.
  if (result.expired) {
    await cancel(active);
    return { ok: true };
  }
  // Stripe refused to expire it: the customer just finished. Apply what Stripe says.
  const record = await applySnapshot(active, result.snapshot!, "sync");
  if (record.status === "paid") return failure(409, "already_paid", "Stripe acaba de confirmar el cobro de este pedido. No se ha registrado otro.");
  if (record.status === "processing") return releaseLinksForManualPayment(orderId, ownerUserId);
  return { ok: true };
}
