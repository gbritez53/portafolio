// Permanent deletion of an opportunity, shared by Vera's API and the owner's API.
// Only opportunities without quotes, orders or extensions can be deleted: those records keep the history of a job and
// the approval limit, so such an opportunity can only be discarded. The activity log (append-only) keeps one
// «Oportunidad eliminada» row with the client and service, written in the same batch as the DELETE.
import { getTurso } from "@/lib/turso";
import { failCode, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { OPPORTUNITY_STATUS_LABELS, type Opportunity } from "@/types/agents";

/** Atomic guard of the DELETE: re-checked inside the statement, so a quote created meanwhile blocks the deletion. */
export const DELETABLE_GUARD = `NOT EXISTS (SELECT 1 FROM agent_quotes q WHERE q.opportunity_id = agent_opportunities.id)
  AND NOT EXISTS (SELECT 1 FROM agent_orders o WHERE o.opportunity_id = agent_opportunities.id)
  AND NOT EXISTS (SELECT 1 FROM agent_opportunities c WHERE c.parent_opportunity_id = agent_opportunities.id)`;

export const HAS_QUOTES_ERROR = "Tiene presupuestos o pedidos y no se puede eliminar. Márcala como «Descartada».";
export const HAS_EXTENSIONS_ERROR = "Tiene ampliaciones vinculadas y no se puede eliminar. Márcala como «Descartada».";

type Actor = { actor: "agent" } | { actor: "owner"; actorId: string };

async function blocker(opportunityId: string): Promise<Response | null> {
  const database = await getTurso();
  const { rows } = await database.execute({
    sql: `SELECT
        EXISTS (SELECT 1 FROM agent_quotes WHERE opportunity_id = ?) OR EXISTS (SELECT 1 FROM agent_orders WHERE opportunity_id = ?) AS has_quotes,
        EXISTS (SELECT 1 FROM agent_opportunities WHERE parent_opportunity_id = ?) AS has_extensions`,
    args: [opportunityId, opportunityId, opportunityId],
  });
  if (Number(rows[0]?.has_quotes)) return failCode(HAS_QUOTES_ERROR, 409, "has_quotes");
  if (Number(rows[0]?.has_extensions)) return failCode(HAS_EXTENSIONS_ERROR, 409, "has_extensions");
  return null;
}

/**
 * Deletes `current` (already loaded within the caller's scope) if its version still matches `expectedVersion`.
 * Returns null on success, or the error response (409 version_conflict, has_quotes or has_extensions).
 */
export async function deleteOpportunity(current: Opportunity, expectedVersion: number, by: Actor): Promise<Response | null> {
  if (current.version !== expectedVersion) return versionConflict();
  const blocked = await blocker(current.id);
  if (blocked) return blocked;
  const database = await getTurso();
  const results = await database.batch([
    {
      sql: `DELETE FROM agent_opportunities WHERE id = ? AND agent_id = ? AND version = ? AND ${DELETABLE_GUARD}`,
      args: [current.id, current.agentId, expectedVersion],
    },
    activityStatement({
      agentId: current.agentId,
      ...(by.actor === "owner" ? { actor: "owner", actorId: by.actorId, source: "server" } : { actor: "agent", source: "agent" }),
      action: "opportunity.deleted",
      entityType: "opportunity",
      entityId: current.id,
      result: OPPORTUNITY_STATUS_LABELS[current.status],
      summary: `${current.clientAlias}${current.service ? ` · ${current.service}` : ""}`,
    }, { onlyIfChanged: true }).statement,
  ], "write");
  if (results[0].rowsAffected === 1) return null;
  // Lost a race: a quote or extension appeared, or the opportunity changed. Report the precise reason.
  return (await blocker(current.id)) ?? versionConflict();
}
