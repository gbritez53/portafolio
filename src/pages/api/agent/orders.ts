import type { APIRoute } from "astro";
import { currentEnvironment } from "@/lib/server/environment";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { checkOrderCreation, checkProgress, dueDate } from "@/lib/agents/orders";
import {
  databaseFailure, failCode, idInUse, isEnum, isUuid, isVersion, noAgent, notFound, nowIso, optionalText, readableCode, versionConflict,
} from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadOpportunities, loadOrders, loadQuotes } from "@/lib/server/agents/queries";
import { ORDER_WORK_STATUS_LABELS, type OrderWorkStatus } from "@/types/agents";

export const prerender = false;

const PROGRESS_STATUSES: OrderWorkStatus[] = ["in_progress", "ready"];
const isPercent = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;

export const GET: APIRoute = async ({ locals }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  try {
    return ok({ orders: await loadOrders({ agentId }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Crea el pedido de un presupuesto aceptado (uno por presupuesto). Importe, cliente y plazo salen del presupuesto. */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) del pedido.", 400);
  if (!isUuid(body.quoteId)) return fail("Indica el presupuesto aceptado del pedido.", 400);
  const id = body.id;
  try {
    const [quote] = await loadQuotes({ agentId }, { id: body.quoteId });
    if (!quote) return notFound("El presupuesto");
    const database = await getTurso();
    const existing = await database.execute({ sql: "SELECT id, agent_id FROM agent_orders WHERE quote_id = ?", args: [quote.id] });
    const previous = existing.rows[0];
    if (previous && String(previous.id) === id && String(previous.agent_id) === agentId) {
      const [order] = await loadOrders({ agentId }, { id });
      return ok({ order });
    }
    const check = checkOrderCreation(quote.status, Boolean(previous));
    if (!check.ok) return failCode(check.error, 409, check.code);

    const [opportunity] = await loadOpportunities({ agentId }, { id: quote.opportunityId });
    const service = opportunity?.service || quote.items[0]?.description || quote.scope.slice(0, 300);
    const code = readableCode("PED");
    const now = nowIso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "order.created", entityType: "order", entityId: id,
      result: ORDER_WORK_STATUS_LABELS.pending, summary: `${code} · ${quote.number} · ${quote.clientName} · ${formatEuros(quote.totalCents)}`,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_orders (id, agent_id, quote_id, opportunity_id, code, client_name, service, amount_cents, due_on,
            revisions_included, created_at, updated_at, sandbox)
          SELECT ?, agent_id, id, opportunity_id, ?, client_name, ?, total_cents, ?, revisions_included, ?, ?, ?
          FROM agent_quotes WHERE id = ? AND agent_id = ? AND status = 'accepted'
          ON CONFLICT DO NOTHING`,
        args: [id, code, service, dueDate(now, quote.deliveryDays), now, now, currentEnvironment().sandboxOrders ? 1 : 0, quote.id, agentId],
      },
      activity.statement,
    ], "write");
    const [order] = await loadOrders({ agentId }, { id });
    if (order) return ok({ order }, results[0].rowsAffected === 1 ? 201 : 200);
    const raced = await database.execute({ sql: "SELECT 1 FROM agent_orders WHERE quote_id = ?", args: [quote.id] });
    return raced.rows.length ? failCode("Este presupuesto ya tiene un pedido.", 409, "order_exists") : idInUse();
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Actualiza el progreso del trabajo (En curso / Listo para entregar). La entrega se registra aparte, con el cobro verificado. */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador del pedido.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  if (!isEnum(body.workStatus, PROGRESS_STATUSES)) return fail("El estado del trabajo debe ser in_progress o ready.", 400);
  if (body.progressPercent !== undefined && !isPercent(body.progressPercent)) return fail("El progreso debe ser un número entero entre 0 y 100.", 400);
  if (body.revisionsUsed !== undefined && !(typeof body.revisionsUsed === "number" && Number.isInteger(body.revisionsUsed) && body.revisionsUsed >= 0 && body.revisionsUsed <= 100)) {
    return fail("Las revisiones usadas deben ser un número entero entre 0 y 100.", 400);
  }
  const note = body.progressNote === undefined ? undefined : optionalText(body.progressNote, 2000);
  if (note === null) return fail("La nota de progreso no puede superar 2000 caracteres.", 400);
  const workStatus = body.workStatus;
  try {
    const [order] = await loadOrders({ agentId }, { id: body.id });
    if (!order) return notFound("El pedido");
    if (order.version !== body.expectedVersion) return versionConflict();
    const check = checkProgress(order.workStatus, workStatus);
    if (!check.ok) return failCode(check.error, 409, check.code);
    const percent = (body.progressPercent as number | undefined) ?? order.progressPercent;
    const progressNote = note ?? order.progressNote;
    const revisionsUsed = (body.revisionsUsed as number | undefined) ?? order.revisionsUsed;
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "order.progress", entityType: "order", entityId: order.id,
      result: ORDER_WORK_STATUS_LABELS[workStatus], summary: `${order.code} · ${percent} %${progressNote ? ` · ${progressNote}` : ""}`,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `UPDATE agent_orders SET work_status = ?, progress_percent = ?, progress_note = ?, revisions_used = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ? AND work_status IN ('pending', 'in_progress', 'ready')`,
        args: [workStatus, percent, progressNote, revisionsUsed, nowIso(), order.id, agentId, order.version],
      },
      activity.statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    const [updated] = await loadOrders({ agentId }, { id: order.id });
    return ok({ order: updated });
  } catch (error) {
    return databaseFailure(error);
  }
};
