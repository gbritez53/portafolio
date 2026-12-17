import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure, failCode, idInUse, isHttpUrl, isUuid, noAgent, notFound, nowIso, requiredText } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadOrders } from "@/lib/server/agents/queries";
import { rowToDeliverable } from "@/lib/server/agents/rows";

export const prerender = false;

/** Adjunta la referencia de un entregable (nombre + enlace o descripcion). En esta version no se suben archivos. */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) del entregable.", 400);
  if (!isUuid(body.orderId)) return fail("Indica el pedido del entregable.", 400);
  const name = requiredText(body.name, 200);
  if (name === null) return fail("Escribe el nombre del entregable (máximo 200 caracteres).", 400);
  const reference = requiredText(body.reference, 2048);
  if (reference === null) return fail("Indica el enlace o la descripción del entregable (máximo 2048 caracteres).", 400);
  const id = body.id;
  try {
    const [order] = await loadOrders({ agentId }, { id: body.orderId });
    if (!order) return notFound("El pedido");
    if (order.workStatus === "delivered" || order.workStatus === "cancelled") {
      return failCode("Este pedido ya está cerrado.", 409, "invalid_state");
    }
    const database = await getTurso();
    const isLink = isHttpUrl(reference);
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "deliverable.added", entityType: "order", entityId: order.id,
      result: "Entregable adjuntado", summary: `${order.code} · ${name}`,
      evidenceUrl: isLink ? reference : "", evidenceText: isLink ? "" : reference,
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_deliveries (id, order_id, agent_id, name, reference, created_at)
          SELECT ?, id, agent_id, ?, ?, ? FROM agent_orders
          WHERE id = ? AND agent_id = ? AND work_status IN ('pending', 'in_progress', 'ready')
          ON CONFLICT(id) DO NOTHING`,
        args: [id, name, reference, nowIso(), order.id, agentId],
      },
      activity.statement,
      { sql: "SELECT * FROM agent_deliveries WHERE id = ? AND agent_id = ?", args: [id, agentId] },
    ], "write");
    const row = results[2].rows[0];
    if (!row) return idInUse();
    return ok({ deliverable: rowToDeliverable(row) }, results[0].rowsAffected === 1 ? 201 : 200);
  } catch (error) {
    return databaseFailure(error);
  }
};
