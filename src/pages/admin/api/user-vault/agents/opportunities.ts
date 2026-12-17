import type { APIRoute } from "astro";
import { fail, ok } from "@/lib/server/http";
import { databaseFailure } from "@/lib/server/agents/api";
import { enumParam, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadOpportunities } from "@/lib/server/agents/queries";
import { OPPORTUNITY_STATUSES } from "@/types/agents";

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
