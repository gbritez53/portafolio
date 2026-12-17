import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure, idInUse, isEnum, isUuid, noAgent, notFound, nowIso, requiredText } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { loadInterventions } from "@/lib/server/agents/queries";
import { INTERVENTION_URGENCY_LABELS, type InterventionUrgency } from "@/types/agents";

export const prerender = false;

const URGENCIES: InterventionUrgency[] = ["normal", "high"];
const ENTITY_TABLES = { opportunity: "agent_opportunities", quote: "agent_quotes", order: "agent_orders" } as const;
type EntityType = keyof typeof ENTITY_TABLES;

export const GET: APIRoute = async ({ locals }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  try {
    return ok({ interventions: await loadInterventions({ agentId }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Solicita la intervencion de Gabriel, opcionalmente sobre una oportunidad, presupuesto o pedido propio. */
export const POST: APIRoute = async ({ locals, request }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Falta el identificador (UUID) de la solicitud.", 400);
  const message = requiredText(body.message, 2000);
  if (message === null) return fail("Explica qué necesitas de Gabriel (máximo 2000 caracteres).", 400);
  const urgency = body.urgency ?? "normal";
  if (!isEnum(urgency, URGENCIES)) return fail("La urgencia debe ser normal o high.", 400);
  const entityType = body.entityType ?? null;
  const entityId = body.entityId ?? null;
  if ((entityType === null) !== (entityId === null)) return fail("Indica a la vez el tipo y el identificador del elemento relacionado.", 400);
  if (entityType !== null && (!isEnum(entityType, Object.keys(ENTITY_TABLES) as EntityType[]) || !isUuid(entityId))) {
    return fail("El elemento relacionado debe ser una oportunidad, un presupuesto o un pedido (con su UUID).", 400);
  }
  const id = body.id;
  try {
    const database = await getTurso();
    if (entityType !== null) {
      const owned = await database.execute({ sql: `SELECT 1 FROM ${ENTITY_TABLES[entityType as EntityType]} WHERE id = ? AND agent_id = ?`, args: [entityId as string, agentId] });
      if (!owned.rows.length) return notFound("El elemento relacionado");
    }
    const now = nowIso();
    const activity = activityStatement({
      agentId, actor: "agent", source: "agent", action: "intervention.requested", entityType: "intervention", entityId: id,
      result: `Abierta · ${INTERVENTION_URGENCY_LABELS[urgency]}`, summary: message.slice(0, 300),
    }, { onlyIfChanged: true });
    const results = await database.batch([
      {
        sql: `INSERT INTO agent_interventions (id, agent_id, entity_type, entity_id, message, urgency, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
        args: [id, agentId, entityType as string | null, entityId as string | null, message, urgency, now, now],
      },
      activity.statement,
    ], "write");
    const intervention = (await loadInterventions({ agentId })).find((row) => row.id === id);
    if (!intervention) return idInUse();
    return ok({ intervention }, results[0].rowsAffected === 1 ? 201 : 200);
  } catch (error) {
    return databaseFailure(error);
  }
};
