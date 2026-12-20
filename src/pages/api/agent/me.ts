import type { APIRoute } from "astro";
import { ok } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { autonomyExplanation } from "@/lib/agents/engagements";
import { databaseFailure, noAgent } from "@/lib/server/agents/api";
import { loadOperatingEnvironment } from "@/lib/server/agents/operating-environment";
import { loadInstructions, loadMetrics, loadSettings } from "@/lib/server/agents/queries";
import { rowToAgent } from "@/lib/server/agents/rows";
import { AGENT_PERMISSIONS, agentLabel } from "@/types/agents";

export const prerender = false;

/**
 * Mision del agente: objetivo, limite de aprobacion y su explicacion, preferencias comerciales (solo lectura),
 * instrucciones activas, metricas propias y entorno.
 */
export const GET: APIRoute = async ({ locals }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  try {
    const database = await getTurso();
    const [agentRows, counts] = await database.batch([
      { sql: "SELECT * FROM agents WHERE id = ?", args: [agentId] },
      {
        sql: `SELECT
            (SELECT COUNT(*) FROM agent_quotes WHERE agent_id = ? AND status = 'pending_approval') AS pending_approvals,
            (SELECT COUNT(*) FROM agent_interventions WHERE agent_id = ? AND status = 'open') AS open_interventions`,
        args: [agentId, agentId],
      },
    ], "read");
    if (!agentRows.rows[0]) return noAgent();
    const { id, handle, displayName, commercialName, status } = rowToAgent(agentRows.rows[0]);
    const settings = await loadSettings(agentId);
    return ok({
      agent: { id, handle, displayName, commercialName, label: agentLabel({ displayName, commercialName }), status },
      mission: {
        goalCents: settings.goalCents,
        approvalThresholdCents: settings.approvalThresholdCents,
        currency: settings.currency,
        timezone: settings.timezone,
        commercial: settings.commercialPrefs,
        autonomy: autonomyExplanation(settings.approvalThresholdCents),
      },
      instructions: await loadInstructions({ agentId }, { activeOnly: true }),
      metrics: await loadMetrics(agentId),
      pending: { approvals: Number(counts.rows[0]?.pending_approvals ?? 0), interventions: Number(counts.rows[0]?.open_interventions ?? 0) },
      permissions: AGENT_PERMISSIONS,
      // Decided on the server for this deployment; nothing in the request can change it.
      environment: await loadOperatingEnvironment(settings),
    });
  } catch (error) {
    return databaseFailure(error);
  }
};
