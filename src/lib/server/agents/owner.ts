// Frontera del propietario de Agentes: no basta con desbloquear la boveda, el usuario debe ser el configurado
// en el servidor (AGENTS_OWNER_USER_ID). Sin configurar, nadie entra. Nunca se usa nada enviado por el cliente.
import { json, noStore } from "@/lib/api-response";
import { safeEqual } from "@/lib/server/constant-time";
import { fail, isUuid } from "@/lib/server/http";
import { failCode } from "@/lib/server/agents/api";
import type { AgentScope } from "@/lib/server/agents/queries";

export type OwnerCheck = { ok: true; userId: string } | { ok: false; response: Response };

/** Se lee en cada peticion (no al cargar el modulo) para que cambiar la variable no requiera otro despliegue de codigo. */
const configuredOwner = () => (import.meta.env.AGENTS_OWNER_USER_ID ?? "").trim();

export function requireOwner(locals: App.Locals): OwnerCheck {
  const userId = locals.userId;
  if (!userId) return { ok: false, response: fail("Solo el propietario de Diseño Creativo puede gestionar los agentes.", 403) };
  const owner = configuredOwner();
  if (!owner) {
    // Denegacion por defecto. Se devuelve al usuario su propio id para que pueda configurar la variable.
    return {
      ok: false,
      response: json({
        error: "La sección Agentes no tiene propietario configurado. Define AGENTS_OWNER_USER_ID en el servidor con tu id de usuario y reinicia.",
        code: "owner_not_configured",
        userId,
      }, { status: 403, headers: noStore }),
    };
  }
  if (!safeEqual(userId, owner)) return { ok: false, response: failCode("Solo el propietario de Diseño Creativo puede gestionar los agentes.", 403, "not_owner") };
  return { ok: true, userId };
}

export const ownerNotFound = (what: string) => failCode(`${what} no existe.`, 404, "not_found");

/** `?agentId=` opcional: un agente concreto o todos. Un valor que no es UUID es un 400. */
export function scopeFromUrl(url: URL): AgentScope | Response {
  const agentId = url.searchParams.get("agentId");
  if (agentId === null || agentId === "") return { allAgents: true };
  return isUuid(agentId) ? { agentId } : fail("El agente indicado no es válido.", 400);
}

/** Parametro de filtro opcional restringido a valores conocidos: undefined si falta, null si no es valido. */
export function enumParam<T extends string>(url: URL, name: string, allowed: readonly T[]): T | undefined | null {
  const value = url.searchParams.get(name);
  if (value === null || value === "") return undefined;
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}
