// Lecturas compartidas por la API del agente (siempre con su agentId) y la del propietario (alcance explicito).
import { computeMetrics } from "@/lib/agents/metrics";
import { paymentLinkState } from "@/lib/agents/checkout";
import { orderPaymentStatus } from "@/lib/agents/orders";
import { engagementQuotes } from "@/lib/agents/engagements";
import { approvalState, requiresApproval } from "@/lib/agents/quotes";
import { getTurso } from "@/lib/turso";
import {
  rowToActivity, rowToAgent, rowToApproval, rowToDeliverable, rowToExpense, rowToInstruction, rowToIntervention,
  rowToCheckout, rowToOpportunity, rowToOrderBase, rowToPayment, rowToQuoteBase, rowToSettings, type CheckoutRecord,
} from "@/lib/server/agents/rows";
import {
  DEFAULT_APPROVAL_THRESHOLD_CENTS, DEFAULT_COMMERCIAL_PREFS, DEFAULT_GOAL_CENTS, type ActivityEntity, type Agent, type AgentActivity, type AgentInstruction,
  type AgentCheckout, type AgentExpense, type AgentIntervention, type AgentMetrics, type AgentPayment, type AgentSettings, type Opportunity,
  type OpportunityStatus, type Order, type OrderPaymentStatus, type OwnerCheckout, type OwnerOrder, type OwnerQuote, type Quote, type QuoteApproval, type QuoteSendRecord, type QuoteStatus,
} from "@/types/agents";

/** Alcance explicito: la API del agente pasa siempre su id; solo el propietario puede pedir todos. */
export type AgentScope = { agentId: string } | { allAgents: true };

function scoped(scope: AgentScope, column = "agent_id"): { sql: string; args: string[] } {
  return "agentId" in scope ? { sql: `${column} = ?`, args: [scope.agentId] } : { sql: "1 = 1", args: [] };
}

export async function loadSettings(agentId: string): Promise<AgentSettings> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT * FROM agent_settings WHERE agent_id = ?", args: [agentId] });
  if (result.rows[0]) return rowToSettings(result.rows[0]);
  return {
    agentId, goalCents: DEFAULT_GOAL_CENTS, approvalThresholdCents: DEFAULT_APPROVAL_THRESHOLD_CENTS,
    currency: "EUR", timezone: "Europe/Madrid", vatRateBps: null, commercialPrefs: { ...DEFAULT_COMMERCIAL_PREFS }, version: 0, updatedAt: "",
  };
}

export interface AgentSummary extends Agent {
  lastActivityAt: string | null;
  lastSeenAt: string | null;
  activeSessions: number;
}

/** Agentes con su ultima actividad registrada (no se infiere ningun estado "trabajando"). */
export async function listAgents(): Promise<AgentSummary[]> {
  const database = await getTurso();
  const result = await database.execute({
    sql: `SELECT a.*,
        (SELECT MAX(created_at) FROM agent_activity WHERE agent_id = a.id) AS last_activity_at,
        (SELECT MAX(last_seen_at) FROM agent_sessions WHERE agent_id = a.id) AS last_seen_ms,
        (SELECT COUNT(*) FROM agent_sessions WHERE agent_id = a.id AND expires_at > ?) AS active_sessions
      FROM agents a ORDER BY a.created_at`,
    args: [Date.now()],
  });
  return result.rows.map((row) => ({
    ...rowToAgent(row),
    lastActivityAt: row.last_activity_at ? String(row.last_activity_at) : null,
    lastSeenAt: row.last_seen_ms ? new Date(Number(row.last_seen_ms)).toISOString() : null,
    activeSessions: Number(row.active_sessions ?? 0),
  }));
}

export async function loadOpportunities(scope: AgentScope, filter: { id?: string; status?: OpportunityStatus } = {}): Promise<Opportunity[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const conditions = [where.sql];
  const args: string[] = [...where.args];
  if (filter.id) { conditions.push("id = ?"); args.push(filter.id); }
  if (filter.status) { conditions.push("status = ?"); args.push(filter.status); }
  const result = await database.execute({ sql: `SELECT * FROM agent_opportunities WHERE ${conditions.join(" AND ")} ORDER BY detected_at DESC, rowid DESC LIMIT 1000`, args });
  return result.rows.map(rowToOpportunity);
}

/**
 * Condicion SQL para guardar un vinculo de ampliacion de forma atomica: la principal sigue siendo raiz del mismo agente
 * y la hija no tiene ampliaciones propias. Argumentos: parentId, parentId, agentId, childId (parentId null siempre pasa).
 */
export const PARENT_LINK_GUARD = `(? IS NULL OR (
    EXISTS (SELECT 1 FROM agent_opportunities p WHERE p.id = ? AND p.agent_id = ? AND p.parent_opportunity_id IS NULL)
    AND NOT EXISTS (SELECT 1 FROM agent_opportunities c WHERE c.parent_opportunity_id = ?)
  ))`;

/** Lo necesario para validar un vinculo de ampliacion: la oportunidad principal pedida y las ampliaciones actuales de la hija (mismo agente). */
export async function loadLinkCandidates(agentId: string, childId: string, parentId: string): Promise<Opportunity[]> {
  const database = await getTurso();
  const result = await database.execute({
    sql: "SELECT * FROM agent_opportunities WHERE agent_id = ? AND (id = ? OR parent_opportunity_id = ?)",
    args: [agentId, parentId, childId],
  });
  return result.rows.map(rowToOpportunity);
}

/** Presupuestos con su estado de aprobacion calculado (acumulado del mismo encargo: principal + ampliaciones; revision actual). */
export async function loadQuotes(scope: AgentScope, filter: { id?: string; opportunityId?: string; status?: QuoteStatus } = {}): Promise<Quote[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const [quoteRows, approvalRows, settingsRows, linkRows] = await database.batch([
    { sql: `SELECT * FROM agent_quotes WHERE ${where.sql} ORDER BY created_at DESC, rowid DESC`, args: where.args },
    { sql: `SELECT * FROM agent_quote_approvals WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args },
    { sql: `SELECT agent_id, approval_threshold_cents FROM agent_settings WHERE ${where.sql}`, args: where.args },
    { sql: `SELECT id, parent_opportunity_id FROM agent_opportunities WHERE ${where.sql}`, args: where.args },
  ], "read");
  const links = linkRows.rows.map((row) => ({ id: String(row.id), parentOpportunityId: row.parent_opportunity_id === null ? null : String(row.parent_opportunity_id) }));
  const thresholds = new Map(settingsRows.rows.map((row) => [String(row.agent_id), Number(row.approval_threshold_cents)]));
  const quotes = quoteRows.rows.map(rowToQuoteBase);
  const approvals = approvalRows.rows.map(rowToApproval);
  return quotes
    .filter((quote) => (!filter.id || quote.id === filter.id) && (!filter.opportunityId || quote.opportunityId === filter.opportunityId) && (!filter.status || quote.status === filter.status))
    .map((quote) => {
      const siblings = engagementQuotes(quote, quotes, links);
      const own = approvals.filter((approval) => approval.quoteId === quote.id);
      const required = requiresApproval(quote, siblings, thresholds.get(quote.agentId) ?? DEFAULT_APPROVAL_THRESHOLD_CENTS);
      return {
        ...quote,
        approvalRequired: required,
        approvalState: approvalState({ status: quote.status, revision: quote.revision, required, approvals: own }),
        lastDecision: own.length ? own[own.length - 1] : null,
      };
    });
}

export async function loadPayments(scope: AgentScope): Promise<AgentPayment[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const result = await database.execute({ sql: `SELECT * FROM agent_payments WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args });
  return result.rows.map(rowToPayment);
}

/** Pedidos con el estado de cobro calculado desde los pagos confirmados y sus entregables. */
export async function loadOrders(scope: AgentScope, filter: { id?: string } = {}): Promise<Order[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const [orderRows, paymentRows, deliverableRows, checkoutRows] = await database.batch([
    { sql: `SELECT * FROM agent_orders WHERE ${where.sql} ORDER BY created_at DESC, rowid DESC`, args: where.args },
    { sql: `SELECT * FROM agent_payments WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args },
    { sql: `SELECT * FROM agent_deliveries WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args },
    { sql: `SELECT * FROM agent_checkout_sessions WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args },
  ], "read");
  const payments = paymentRows.rows.map(rowToPayment);
  const deliverables = deliverableRows.rows.map(rowToDeliverable);
  const checkouts = checkoutRows.rows.map(rowToCheckout);
  const now = Date.now();
  return orderRows.rows
    .map(rowToOrderBase)
    .filter((order) => !filter.id || order.id === filter.id)
    .map((order) => {
      const orderPayments = payments.filter((row) => row.orderId === order.id);
      const payment = orderPaymentStatus(order.amountCents, orderPayments, order.sandbox);
      const latest = currentCheckout(checkouts.filter((row) => row.orderId === order.id));
      return {
        ...order,
        paymentStatus: payment.status,
        paymentSimulated: payment.simulated,
        checkout: latest ? toAgentCheckout(latest, payment.status, orderPayments, now) : null,
        deliverables: deliverables.filter((row) => row.orderId === order.id),
      };
    });
}

export async function loadMetrics(agentId: string): Promise<AgentMetrics> {
  const settings = await loadSettings(agentId);
  return loadScopedMetrics({ agentId }, settings.goalCents, settings.vatRateBps);
}

/** Metricas de un agente o de todos (propietario). Solo cuenta lo real; lo simulado va aparte en `simulated`. */
export async function loadScopedMetrics(scope: AgentScope, goalCents: number, vatRateBps: number | null): Promise<AgentMetrics> {
  const database = await getTurso();
  const where = scoped(scope);
  const [payments, expenses, quotes, orders, fees] = await database.batch([
    { sql: `SELECT * FROM agent_payments WHERE ${where.sql}`, args: where.args },
    { sql: `SELECT * FROM agent_expenses WHERE ${where.sql}`, args: where.args },
    { sql: `SELECT id, status, sent_at FROM agent_quotes WHERE ${where.sql}`, args: where.args },
    { sql: `SELECT id, quote_id, amount_cents, work_status, sandbox FROM agent_orders WHERE ${where.sql}`, args: where.args },
    { sql: `SELECT payment_id, fee_cents FROM agent_checkout_sessions WHERE ${where.sql} AND status = 'paid' AND payment_id IS NOT NULL AND fee_cents IS NOT NULL`, args: where.args },
  ], "read");
  return computeMetrics({
    stripeFees: fees.rows.map((row) => ({ paymentId: String(row.payment_id), feeCents: Number(row.fee_cents) })),
    goalCents,
    vatRateBps,
    payments: payments.rows.map(rowToPayment),
    expenses: expenses.rows.map(rowToExpense),
    quotes: quotes.rows.map((row) => ({ id: String(row.id), status: String(row.status) as QuoteStatus, sentAt: row.sent_at ? String(row.sent_at) : null })),
    orders: orders.rows.map((row) => ({
      id: String(row.id), quoteId: String(row.quote_id), amountCents: Number(row.amount_cents),
      workStatus: String(row.work_status) as Order["workStatus"], sandbox: Number(row.sandbox) === 1,
    })),
  });
}

/** Ajustes de todos los agentes (propietario), por agentId. */
export async function loadAllSettings(): Promise<Map<string, AgentSettings>> {
  const database = await getTurso();
  const result = await database.execute("SELECT * FROM agent_settings");
  return new Map(result.rows.map((row) => [String(row.agent_id), rowToSettings(row)]));
}

export async function loadExpenses(scope: AgentScope, filter: { orderId?: string } = {}): Promise<AgentExpense[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const conditions = [where.sql];
  const args: string[] = [...where.args];
  if (filter.orderId) { conditions.push("order_id = ?"); args.push(filter.orderId); }
  const result = await database.execute({ sql: `SELECT * FROM agent_expenses WHERE ${conditions.join(" AND ")} ORDER BY incurred_on DESC, rowid DESC`, args });
  return result.rows.map(rowToExpense);
}

/** Todas las decisiones de Gabriel (cualquier revision) en orden cronologico. */
export async function loadApprovals(scope: AgentScope): Promise<QuoteApproval[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const result = await database.execute({ sql: `SELECT * FROM agent_quote_approvals WHERE ${where.sql} ORDER BY created_at, rowid`, args: where.args });
  return result.rows.map(rowToApproval);
}

/** Historial (actividad, mas reciente primero) de cada entidad del tipo indicado, agrupado por entityId. */
export async function loadHistory(scope: AgentScope, entityType: ActivityEntity): Promise<Map<string, AgentActivity[]>> {
  const database = await getTurso();
  const where = scoped(scope);
  const result = await database.execute({
    sql: `SELECT * FROM agent_activity WHERE ${where.sql} AND entity_type = ? AND entity_id IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 5000`,
    args: [...where.args, entityType],
  });
  const history = new Map<string, AgentActivity[]>();
  for (const row of result.rows.map(rowToActivity)) {
    const list = history.get(row.entityId!) ?? [];
    list.push(row);
    history.set(row.entityId!, list);
  }
  return history;
}

/** E-mail send attempt as the panels see it: no agent id, no idempotency key, never a provider secret. */
export function rowToQuoteSend(row: Record<string, unknown>): QuoteSendRecord {
  return {
    id: String(row.id),
    quoteId: String(row.quote_id),
    revision: Number(row.revision),
    documentId: String(row.document_id ?? ""),
    mode: String(row.mode) as QuoteSendRecord["mode"],
    status: String(row.status) as QuoteSendRecord["status"],
    recipient: String(row.recipient ?? ""),
    subject: String(row.subject ?? ""),
    message: String(row.message ?? ""),
    provider: String(row.provider ?? ""),
    providerMessageId: String(row.provider_message_id ?? ""),
    error: String(row.error ?? ""),
    retryable: Number(row.retryable) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** E-mail send attempts (oldest first), optionally of one quote. */
export async function loadQuoteSends(scope: AgentScope, filter: { quoteId?: string } = {}): Promise<QuoteSendRecord[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const quote = filter.quoteId ? { sql: " AND quote_id = ?", args: [filter.quoteId] } : { sql: "", args: [] };
  const result = await database.execute({
    sql: `SELECT * FROM agent_quote_sends WHERE ${where.sql}${quote.sql} ORDER BY created_at, rowid`,
    args: [...where.args, ...quote.args],
  });
  return result.rows.map(rowToQuoteSend);
}

/** Presupuestos para el propietario: con todas sus decisiones, su historial de cambios y sus envíos por correo. */
export async function loadOwnerQuotes(scope: AgentScope, filter: { id?: string; opportunityId?: string; status?: QuoteStatus } = {}): Promise<OwnerQuote[]> {
  const [quotes, approvals, history, sends] = await Promise.all([loadQuotes(scope, filter), loadApprovals(scope), loadHistory(scope, "quote"), loadQuoteSends(scope)]);
  return quotes.map((quote) => ({
    ...quote,
    approvals: approvals.filter((approval) => approval.quoteId === quote.id),
    history: history.get(quote.id) ?? [],
    sends: sends.filter((send) => send.quoteId === quote.id),
  }));
}

/** Pedidos para el propietario: con sus cobros, devoluciones e historial. */
/** The link that matters for an order: its active one (creating/open/processing) or, if none, the most recent. */
export function currentCheckout<T extends { status: string }>(records: T[]): T | null {
  return records.find((row) => row.status === "creating" || row.status === "open" || row.status === "processing") ?? records.at(-1) ?? null;
}

/** Sums of confirmed payments and refunds of one order (cents). */
function collected(payments: AgentPayment[]) {
  const confirmed = payments.filter((row) => row.status === "confirmed");
  const sum = (kind: "payment" | "refund") => confirmed.filter((row) => row.kind === kind).reduce((total, row) => total + row.amountCents, 0);
  return { paidCents: sum("payment"), refundedCents: sum("refund") };
}

/** Agent view of a link: no Stripe ids, no fees; the URL only while it can be paid. */
export function toAgentCheckout(record: CheckoutRecord, paymentStatus: OrderPaymentStatus, payments: AgentPayment[], now = Date.now()): AgentCheckout {
  const totals = collected(payments);
  const state = paymentLinkState({ paymentStatus, ...totals, checkout: record, now });
  return {
    id: record.id,
    status: record.status,
    state,
    livemode: record.livemode,
    amountCents: record.amountCents,
    url: (state === "generated" || state === "awaiting_payment") && record.url ? record.url : null,
    expiresAt: record.expiresAt,
    sharedAt: record.sharedAt,
    completedAt: record.completedAt,
    createdAt: record.createdAt,
    refundedCents: totals.refundedCents,
  };
}

export async function loadCheckouts(scope: AgentScope, filter: { orderId?: string } = {}): Promise<CheckoutRecord[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const order = filter.orderId ? { sql: " AND order_id = ?", args: [filter.orderId] } : { sql: "", args: [] };
  const result = await database.execute({
    sql: `SELECT * FROM agent_checkout_sessions WHERE ${where.sql}${order.sql} ORDER BY created_at, rowid`,
    args: [...where.args, ...order.args],
  });
  return result.rows.map(rowToCheckout);
}

export async function loadOwnerOrders(scope: AgentScope, filter: { id?: string } = {}): Promise<OwnerOrder[]> {
  const [orders, payments, history, checkouts] = await Promise.all([loadOrders(scope, filter), loadPayments(scope), loadHistory(scope, "order"), loadCheckouts(scope)]);
  const now = Date.now();
  return orders.map((order) => ({
    ...order,
    checkouts: checkouts
      .filter((row) => row.orderId === order.id)
      .map((row): OwnerCheckout => ({
        // The URL follows the agent rule: only while the link can still be paid (never for a closed or expired one).
        ...toAgentCheckout(row, order.paymentStatus, payments.filter((payment) => payment.orderId === order.id), now),
        stripeSessionId: row.stripeSessionId,
        paymentIntentId: row.paymentIntentId,
        paymentId: row.paymentId,
        feeCents: row.feeCents,
        netCents: row.netCents,
        reviewReason: row.reviewReason,
      })),
    payments: payments.filter((payment) => payment.orderId === order.id),
    history: history.get(order.id) ?? [],
  }));
}

export async function loadActivity(scope: AgentScope, filter: { entityType?: ActivityEntity; entityId?: string; limit?: number } = {}): Promise<AgentActivity[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const conditions = [where.sql];
  const args: Array<string | number> = [...where.args];
  if (filter.entityType) { conditions.push("entity_type = ?"); args.push(filter.entityType); }
  if (filter.entityId) { conditions.push("entity_id = ?"); args.push(filter.entityId); }
  args.push(Math.min(Math.max(filter.limit ?? 100, 1), 500));
  // The client name is read from the row's entity (read-only join): the stored history is never changed.
  const result = await database.execute({
    sql: `SELECT agent_activity.*, CASE entity_type
        WHEN 'opportunity' THEN (SELECT client_alias FROM agent_opportunities WHERE agent_opportunities.id = agent_activity.entity_id)
        WHEN 'quote' THEN (SELECT client_name FROM agent_quotes WHERE agent_quotes.id = agent_activity.entity_id)
        WHEN 'order' THEN (SELECT client_name FROM agent_orders WHERE agent_orders.id = agent_activity.entity_id)
      END AS client_name
      FROM agent_activity WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    args,
  });
  return result.rows.map(rowToActivity);
}

export async function loadInstructions(scope: AgentScope, options: { activeOnly?: boolean } = {}): Promise<AgentInstruction[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const active = options.activeOnly ? " AND active = 1" : "";
  const result = await database.execute({ sql: `SELECT * FROM agent_instructions WHERE ${where.sql}${active} ORDER BY created_at DESC, rowid DESC`, args: where.args });
  return result.rows.map(rowToInstruction);
}

export async function loadInterventions(scope: AgentScope): Promise<AgentIntervention[]> {
  const database = await getTurso();
  const where = scoped(scope);
  const result = await database.execute({ sql: `SELECT * FROM agent_interventions WHERE ${where.sql} ORDER BY created_at DESC, rowid DESC`, args: where.args });
  return result.rows.map(rowToIntervention);
}
