import type { APIRoute } from "astro";
import { fail, isUuid, ok } from "@/lib/server/http";
import { databaseFailure } from "@/lib/server/agents/api";
import { enumParam, requireOwner, scopeFromUrl } from "@/lib/server/agents/owner";
import { loadActivity } from "@/lib/server/agents/queries";
import type { ActivityEntity } from "@/types/agents";

export const prerender = false;

const ENTITIES: ActivityEntity[] = ["agent", "session", "opportunity", "quote", "order", "deliverable", "payment", "intervention", "instruction", "settings", "expense"];

/** Cronologia de todos los agentes (solo lectura; generada por el servidor). Filtros: agentId, entityType, entityId, limit. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const scope = scopeFromUrl(url);
  if (scope instanceof Response) return scope;
  const entityType = enumParam(url, "entityType", ENTITIES);
  if (entityType === null) return fail("Tipo de elemento no válido.", 400);
  const entityId = url.searchParams.get("entityId") || undefined;
  if (entityId !== undefined && !isUuid(entityId)) return fail("El elemento indicado no es válido.", 400);
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit ? Number(rawLimit) : 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return fail("El límite debe estar entre 1 y 500.", 400);
  try {
    return ok({ activity: await loadActivity(scope, { entityType, entityId, limit }) });
  } catch (error) {
    return databaseFailure(error);
  }
};
