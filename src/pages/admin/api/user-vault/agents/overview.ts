import type { APIRoute } from "astro";
import { ok } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { databaseFailure } from "@/lib/server/agents/api";
import { requireOwner } from "@/lib/server/agents/owner";
import { listAgents, loadActivity, loadAllSettings, loadMetrics, loadScopedMetrics, loadSettings } from "@/lib/server/agents/queries";
import { SIMULATED_LABEL, type OwnerOverview } from "@/types/agents";

export const prerender = false;

/**
 * Resumen del propietario: agentes con su estado de acceso y ultima actividad registrada (nunca un estado inferido
 * como "trabajando"), metricas reales por agente y totales, y el bloque simulado aparte y etiquetado.
 */
export const GET: APIRoute = async ({ locals }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  try {
    const agents = await listAgents();
    const allSettings = await loadAllSettings();
    const overviews = await Promise.all(agents.map(async (agent) => ({
      ...agent,
      settings: allSettings.get(agent.id) ?? await loadSettings(agent.id),
      metrics: await loadMetrics(agent.id),
    })));
    const goalCents = overviews.reduce((sum, agent) => sum + agent.settings.goalCents, 0);
    // Base e IVA de los totales solo si todos los agentes comparten el mismo tipo conocido.
    const rates = new Set(overviews.map((agent) => agent.settings.vatRateBps));
    const vatRateBps = rates.size === 1 ? [...rates][0] : null;
    const totals = await loadScopedMetrics({ allAgents: true }, goalCents, vatRateBps);
    const database = await getTurso();
    const counts = await database.execute(`SELECT
        (SELECT COUNT(*) FROM agent_quotes WHERE status = 'pending_approval') AS approvals,
        (SELECT COUNT(*) FROM agent_interventions WHERE status = 'open') AS interventions`);
    const body: OwnerOverview = {
      agents: overviews,
      totals,
      simulated: { label: SIMULATED_LABEL, ...totals.simulated },
      pending: { approvals: Number(counts.rows[0]?.approvals ?? 0), interventions: Number(counts.rows[0]?.interventions ?? 0) },
      recentActivity: await loadActivity({ allAgents: true }, { limit: 20 }),
    };
    return ok(body);
  } catch (error) {
    return databaseFailure(error);
  }
};
