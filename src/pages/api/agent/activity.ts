import type { APIRoute } from "astro";
import { fail, ok } from "@/lib/server/http";
import { databaseFailure, isEnum, isUuid, noAgent } from "@/lib/server/agents/api";
import { loadActivity } from "@/lib/server/agents/queries";
import type { ActivityEntity } from "@/types/agents";

export const prerender = false;

const ENTITIES: ActivityEntity[] = ["agent", "session", "opportunity", "quote", "order", "deliverable", "payment", "intervention", "instruction", "settings", "expense"];

/** Historial propio del agente, solo lectura. No hay ninguna ruta del agente que lo modifique o borre. */
export const GET: APIRoute = async ({ locals, url }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  const entityType = url.searchParams.get("entityType");
  const entityId = url.searchParams.get("entityId");
  const limit = Number(url.searchParams.get("limit") ?? 100);
  if (entityType && !isEnum(entityType, ENTITIES)) return fail("Filtro de tipo no válido.", 400);
  if (entityId && !isUuid(entityId)) return fail("Filtro de identificador no válido.", 400);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return fail("El límite debe estar entre 1 y 500.", 400);
  try {
    const activity = await loadActivity({ agentId }, { entityType: (entityType as ActivityEntity) || undefined, entityId: entityId || undefined, limit });
    // El agente no ve que usuario propietario actuo: solo el tipo de actor.
    return ok({ activity });
  } catch (error) {
    return databaseFailure(error);
  }
};
