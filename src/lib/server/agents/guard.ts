// Frontera de autenticacion de agentes para /api/agent/*: denegacion por defecto e independiente del panel.
import type { AstroCookies } from "astro";
import { fail } from "@/lib/server/http";
import { AGENT_COOKIE, agentCookieOptions, resolveAgentSession } from "@/lib/server/agents/auth";

export const AGENT_API_PREFIX = "/api/agent";

/** Unicas rutas sin sesion: iniciar sesion, consultar si hay sesion (sin datos) y canjear la invitacion. */
const PUBLIC_ROUTES = new Set([
  `POST ${AGENT_API_PREFIX}/session`,
  `GET ${AGENT_API_PREFIX}/session`,
  `POST ${AGENT_API_PREFIX}/invitation`,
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
    response = await next();
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
