import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { engagementLabel, resolveParentLink } from "@/lib/agents/engagements";
import { databaseFailure, failCode, isUuid, isVersion, nowIso, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { enumParam, ownerNotFound, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadLinkCandidates, loadOpportunities, PARENT_LINK_GUARD } from "@/lib/server/agents/queries";
import { deleteOpportunity } from "@/lib/server/agents/opportunity-delete";
import { OPPORTUNITY_STATUS_LABELS, OPPORTUNITY_STATUSES } from "@/types/agents";

export const prerender = false;

/** Oportunidades de todos los agentes (o de `?agentId=`), filtrables por `?status=`. Historial: /activity?entityType=opportunity. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const status = enumParam(url, "status", OPPORTUNITY_STATUSES);
  if (status === null) return fail("Estado de oportunidad no válido.", 400);
  try {
    return ok({ opportunities: await loadOpportunities(scope, { status }) });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Solo el propietario: marca una oportunidad como ampliacion de otro encargo del mismo agente
 * (`parentOpportunityId`, se guarda siempre la principal) o la deja como encargo independiente (null).
 * Control de concurrencia con expectedVersion. Nunca agrupa por nombre de cliente.
 */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Indica la oportunidad.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  const requested = body.parentOpportunityId;
  if (requested === undefined || (requested !== null && !isUuid(requested))) {
    return fail("Indica la oportunidad principal (UUID) o null para dejarla como encargo independiente.", 400);
  }
  try {
    const [current] = await loadOpportunities({ allAgents: true }, { id: body.id });
    if (!current) return ownerNotFound("La oportunidad");
    if (current.version !== body.expectedVersion) return versionConflict();
    const { agentId } = current;
    const candidates = requested === null ? [] : await loadLinkCandidates(agentId, current.id, requested);
    const link = resolveParentLink({ childId: current.id, requestedParentId: requested, opportunities: candidates });
    if (!link.ok) return link.status === 404 ? ownerNotFound("La oportunidad principal del mismo agente") : failCode(link.error, link.status, link.code);
    const previous = current.parentOpportunityId ?? null;
    if (link.parentId === previous) return ok({ opportunity: current });

    const named = async (id: string) => {
      const row = candidates.find((candidate) => candidate.id === id) ?? (await loadOpportunities({ agentId }, { id }))[0];
      return row ? engagementLabel(row) : "otro encargo";
    };
    const summary = link.parentId
      ? `Registrada como ampliación de ${await named(link.parentId)}`
      : `Encargo independiente (ya no es ampliación de ${previous ? await named(previous) : "otro encargo"})`;
    const database = await getTurso();
    const results = await database.batch([
      {
        sql: `UPDATE agent_opportunities SET parent_opportunity_id = ?, updated_at = ?, version = version + 1
          WHERE id = ? AND agent_id = ? AND version = ? AND ${PARENT_LINK_GUARD}`,
        args: [link.parentId, nowIso(), current.id, agentId, current.version, link.parentId, link.parentId, agentId, current.id],
      },
      activityStatement({
        agentId, actor: "owner", actorId: owner.userId, source: "server", action: "opportunity.updated",
        entityType: "opportunity", entityId: current.id, result: OPPORTUNITY_STATUS_LABELS[current.status], summary,
      }, { onlyIfChanged: true }).statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    const [opportunity] = await loadOpportunities({ agentId }, { id: current.id });
    return ok({ opportunity });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Solo el propietario: elimina definitivamente una oportunidad de cualquier agente, con las mismas protecciones que Vera. */
export const DELETE: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.id)) return fail("Indica la oportunidad.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás viendo).", 400);
  try {
    const [current] = await loadOpportunities({ allAgents: true }, { id: body.id });
    if (!current) return ownerNotFound("La oportunidad");
    return (await deleteOpportunity(current, body.expectedVersion, { actor: "owner", actorId: owner.userId })) ?? ok({ deleted: current.id });
  } catch (error) {
    return databaseFailure(error);
  }
};
