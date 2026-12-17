import type { APIRoute } from "astro";
import { ok } from "@/lib/server/http";
import { databaseFailure } from "@/lib/server/agents/api";
import { requireOwner } from "@/lib/server/agents/owner";
import { loadSalesReport } from "@/lib/server/agents/sales";

export const prerender = false;

/** Ventas con cobro confirmado: reales y simuladas por separado, comisiones, gastos, margen y estado de facturacion. */
export const GET: APIRoute = async ({ locals }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  try {
    return ok(await loadSalesReport(owner.userId));
  } catch (error) {
    return databaseFailure(error);
  }
};
