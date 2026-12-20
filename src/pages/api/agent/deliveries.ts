import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { checkDelivery } from "@/lib/agents/orders";
import { databaseFailure, failCode, isUuid, isVersion, noAgent, notFound, nowIso, optionalText, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadOrders } from "@/lib/server/agents/queries";

export const prerender = false;

/**
 * El cobro se comprueba otra vez en SQL: si se devuelve a la vez, la entrega no se registra. En un pedido real solo
 * cuentan los cobros reales (D9); un trigger lo impone ademas en la base de datos.
 */
const COUNTED = "(agent_orders.sandbox = 1 OR simulated = 0)";
const PAID_GUARD = `AND (SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_cents ELSE amount_cents END), 0)
      FROM agent_payments WHERE order_id = agent_orders.id AND status = 'confirmed' AND ${COUNTED}) >= agent_orders.amount_cents
    AND (agent_orders.amount_cents = 0 OR EXISTS (SELECT 1 FROM agent_payments WHERE order_id = agent_orders.id AND status = 'confirmed' AND kind = 'payment' AND ${COUNTED}))`;

/** Registra la entrega de un pedido. Bloqueada hasta que el servidor verifica el cobro. */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.orderId)) return fail("Indica el pedido entregado.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  const note = optionalText(body.note, 2000);
  if (note === null) return fail("La nota de entrega no puede superar 2000 caracteres.", 400);
  try {
    const [order] = await loadOrders({ agentId }, { id: body.orderId });
    if (!order) return notFound("El pedido");
    if (order.version !== body.expectedVersion) return versionConflict();
    const check = checkDelivery(order.workStatus, order.paymentStatus);
    if (!check.ok) return failCode(check.error, 409, check.code);
    const now = nowIso();
    const database = await getTurso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "order.delivered", entityType: "order", entityId: order.id,
      result: "Entregado", summary: `${order.code} · ${order.deliverables.length} entregable(s)${note ? ` · ${note}` : ""}`,
      evidenceText: order.paymentSimulated ? "Cobro de prueba (no es un ingreso real), verificado por el servidor." : "Cobro verificado por el servidor.",
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `UPDATE agent_orders SET work_status = 'delivered', delivered_at = ?, delivery_note = ?, progress_percent = 100, updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ? AND work_status IN ('pending', 'in_progress', 'ready') ${PAID_GUARD}`,
        args: [now, note, now, order.id, agentId, order.version],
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
