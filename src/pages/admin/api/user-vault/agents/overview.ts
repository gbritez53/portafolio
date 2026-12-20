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
    // Match loadSalesReport: count a paid order once, even with multiple payments or refunds.
    const counts = await database.execute(`
      WITH sales_by_order AS (
        SELECT o.id, (o.sandbox = 1 OR MIN(p.simulated) = 1) AS is_test
        FROM agent_orders o JOIN agent_payments p ON p.order_id = o.id
        WHERE p.status = 'confirmed'
        GROUP BY o.id
        HAVING MAX(p.kind = 'payment') = 1
      )
      SELECT
        (SELECT COUNT(*) FROM agent_opportunities) AS opportunities,
        (SELECT COUNT(*) FROM agent_quotes) AS quotes,
        (SELECT COUNT(*) FROM agent_orders) AS orders,
        (SELECT COUNT(*) FROM sales_by_order WHERE is_test = 0) AS sales,
        (SELECT COUNT(*) FROM sales_by_order WHERE is_test = 1) AS test_sales,
        (SELECT COUNT(*) FROM agent_activity) AS activity,
        (SELECT COUNT(*) FROM agent_quotes WHERE status = 'pending_approval') AS approvals,
        (SELECT COUNT(*) FROM agent_interventions WHERE status = 'open') AS interventions`);
    const row = counts.rows[0];
    const body: OwnerOverview = {
      agents: overviews,
      totals,
      simulated: { label: SIMULATED_LABEL, ...totals.simulated },
      tabCounts: {
        opportunities: Number(row.opportunities), quotes: Number(row.quotes), orders: Number(row.orders),
        sales: Number(row.sales), testSales: Number(row.test_sales), activity: Number(row.activity),
      },
      pending: { approvals: Number(row.approvals), interventions: Number(row.interventions) },
      recentActivity: await loadActivity({ allAgents: true }, { limit: 20 }),
    };
    return ok(body);
  } catch (error) {
    return databaseFailure(error);
  }
};
