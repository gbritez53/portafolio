import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure, failCode, isUuid, isVersion, nowIso, requiredText, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { enumParam, ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadInterventions } from "@/lib/server/agents/queries";
import { rowToIntervention } from "@/lib/server/agents/rows";
import type { AgentIntervention, InterventionStatus } from "@/types/agents";

export const prerender = false;

const STATUSES: InterventionStatus[] = ["open", "resolved"];

async function findIntervention(id: string): Promise<AgentIntervention | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT * FROM agent_interventions WHERE id = ?", args: [id] });
  return result.rows[0] ? rowToIntervention(result.rows[0]) : null;
}

/** Solicitudes de intervencion de los agentes. Filtros: agentId, status=open|resolved. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const status = enumParam(url, "status", STATUSES);
  if (status === null) return fail("Estado no válido. Usa open o resolved.", 400);
  try {
    const interventions = await loadInterventions(scope);
    return ok({ interventions: status ? interventions.filter((row) => row.status === status) : interventions });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Resuelve una intervencion abierta con la respuesta de Gabriel (el agente la ve en su espacio). */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Indica la intervención.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás viendo).", 400);
  const resolution = requiredText(body.resolution, 2000);
  if (resolution === null) return fail("Escribe la respuesta (máximo 2000 caracteres).", 400);
  try {
    const current = await findIntervention(body.id);
    if (!current) return ownerNotFound("La intervención");
    if (current.version !== body.expectedVersion) return versionConflict();
    if (current.status !== "open") return failCode("Esta intervención ya está resuelta.", 409, "invalid_state");
    const now = nowIso();
    const database = await getTurso();
    const results = await database.batch([
      {
        sql: `UPDATE agent_interventions SET status = 'resolved', resolution = ?, resolved_by = ?, resolved_at = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND version = ? AND status = 'open'`,
        args: [resolution, owner.userId, now, now, current.id, current.version],
      },
      activityStatement({
        agentId: current.agentId, actor: "owner", actorId: owner.userId, source: "server", action: "intervention.resolved",
        entityType: "intervention", entityId: current.id, result: "Resuelta", summary: resolution.slice(0, 200),
      }, { onlyIfChanged: true }).statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    return ok({ intervention: await findIntervention(current.id) });
  } catch (error) {
    return databaseFailure(error);
  }
};
