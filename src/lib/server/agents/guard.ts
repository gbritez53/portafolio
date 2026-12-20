// Frontera de autenticacion de agentes para /api/agent/*: denegacion por defecto e independiente del panel.
import type { AstroCookies } from "astro";
import { fail } from "@/lib/server/http";
import { failCode } from "@/lib/server/agents/api";
import { currentEnvironment, ENVIRONMENT_UNVERIFIED_MESSAGE } from "@/lib/server/environment";
import { AGENT_COOKIE, agentCookieOptions, resolveAgentSession } from "@/lib/server/agents/auth";

export const AGENT_API_PREFIX = "/api/agent";

/** Unicas rutas sin sesion: iniciar sesion, consultar si hay sesion (sin datos) y canjear la invitacion. */
const PUBLIC_ROUTES = new Set([
  `POST ${AGENT_API_PREFIX}/session`,
  `GET ${AGENT_API_PREFIX}/session`,
  `POST ${AGENT_API_PREFIX}/invitation`,
]);

/**
 * Escrituras que siguen permitidas con el entorno sin verificar: pedir ayuda a Gabriel y cerrar sesion.
 * Iniciar sesion y canjear la invitacion son PUBLIC_ROUTES: identidad, no operaciones comerciales.
 */
const WRITES_WHEN_UNVERIFIED = new Set([
  `POST ${AGENT_API_PREFIX}/interventions`,
  `DELETE ${AGENT_API_PREFIX}/session`,
]);

export const isAgentApiPath = (path: string) => path === AGENT_API_PREFIX || path.startsWith(`${AGENT_API_PREFIX}/`);

interface GuardContext {
  request: Request;
  url: URL;
  cookies: AstroCookies;
  locals: App.Locals;
}

export async function agentApiGuard(context: GuardContext, next: () => Promise<Response>): Promise<Response> {
  const path = context.url.pathname.replace(/\/+$/, "");
  let response: Response;
  if (PUBLIC_ROUTES.has(`${context.request.method} ${path}`)) {
    response = await next();
  } else {
    let agentId: string | null;
    const token = context.cookies.get(AGENT_COOKIE)?.value;
    try {
      agentId = await resolveAgentSession(token);
    } catch {
      return fail("No se pudo comprobar el acceso del agente.", 503);
    }
    if (!agentId) return fail("Inicia sesión en el espacio de trabajo para continuar.", 401);
    context.locals.agentId = agentId;
    context.cookies.set(AGENT_COOKIE, token!, agentCookieOptions);
    const route = `${context.request.method} ${path}`;
    const write = context.request.method !== "GET" && context.request.method !== "HEAD";
    if (write && !WRITES_WHEN_UNVERIFIED.has(route) && currentEnvironment().name === "unknown") {
      // Nada se escribe: lo que ya existe queda intacto y se puede seguir consultando.
      response = failCode(ENVIRONMENT_UNVERIFIED_MESSAGE, 503, "environment_unverified");
    } else {
      response = await next();
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
