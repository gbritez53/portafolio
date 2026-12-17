import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { consumeAttempt, resetAttempts } from "@/lib/server/rate-limit";
import { clientIp, databaseFailure } from "@/lib/server/agents/api";
import {
  AGENT_COOKIE, AGENT_RATE_LIMIT, agentCookieOptions, deleteAgentSession, loginAgent, PASSPHRASE_MAX_LENGTH, resolveAgentSession,
} from "@/lib/server/agents/auth";

export const prerender = false;

const HANDLE = /^[a-z0-9][a-z0-9_-]{1,39}$/i;

/** Estado de la sesion, sin datos: la UI decide si muestra el login o el espacio de trabajo. */
export const GET: APIRoute = async ({ cookies }) => {
  try {
    const token = cookies.get(AGENT_COOKIE)?.value;
    const agentId = await resolveAgentSession(token);
    if (!agentId) return ok({ authenticated: false });
    cookies.set(AGENT_COOKIE, token!, agentCookieOptions);
    return ok({ authenticated: true });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Login: identificador del agente + frase de acceso. Errores genericos y limitados por IP y en global. */
export const POST: APIRoute = async (context) => {
  const body = await readBody(context.request);
  const handle = body?.handle;
  const passphrase = body?.passphrase;
  if (typeof handle !== "string" || typeof passphrase !== "string" || !handle || !passphrase || passphrase.length > PASSPHRASE_MAX_LENGTH) {
    return fail("Escribe el identificador del agente y su frase de acceso.", 400);
  }
  try {
    const key = `${AGENT_RATE_LIMIT.ipPrefix}${clientIp(context)}`;
    const limit = await consumeAttempt(key);
    const global = limit.allowed ? await consumeAttempt(AGENT_RATE_LIMIT.globalKey, AGENT_RATE_LIMIT.globalLimit) : limit;
    if (!global.allowed) {
      return fail("Demasiados intentos. Espera unos minutos antes de volver a intentarlo.", 429, { "Retry-After": String(global.retryAfterSeconds) });
    }
    const session = HANDLE.test(handle) ? await loginAgent(handle.toLowerCase(), passphrase) : null;
    if (!session) return fail("Identificador o frase de acceso incorrectos, o acceso no activo.", 401);
    await deleteAgentSession(context.cookies.get(AGENT_COOKIE)?.value);
    await resetAttempts(key);
    context.cookies.set(AGENT_COOKIE, session.token, agentCookieOptions);
    return ok({ ok: true });
  } catch (error) {
    return databaseFailure(error);
  }
};

/** Cierra la sesion actual (requiere sesion valida: lo comprueba el middleware). */
export const DELETE: APIRoute = async ({ cookies }) => {
  try {
    await deleteAgentSession(cookies.get(AGENT_COOKIE)?.value);
    cookies.set(AGENT_COOKIE, "", { ...agentCookieOptions, maxAge: 0 });
    return ok({ ok: true });
  } catch (error) {
    return databaseFailure(error);
  }
};
