import type { APIRoute } from "astro";
import { fail, isUuid, ok } from "@/lib/server/http";
import { databaseFailure } from "@/lib/server/agents/api";
import { enumParam, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadOwnerQuotes } from "@/lib/server/agents/queries";
import { QUOTE_STATUSES } from "@/types/agents";

export const prerender = false;

/** Presupuestos con historial de aprobaciones (todas las revisiones) y de cambios. Filtros: agentId, status, opportunityId. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const status = enumParam(url, "status", QUOTE_STATUSES);
  if (status === null) return fail("Estado de presupuesto no válido.", 400);
  const opportunityId = url.searchParams.get("opportunityId") || undefined;
  if (opportunityId !== undefined && !isUuid(opportunityId)) return fail("La oportunidad indicada no es válida.", 400);
  try {
    return ok({ quotes: await loadOwnerQuotes(scope, { status, opportunityId }) });
  } catch (error) {
    return databaseFailure(error);
  }
};
