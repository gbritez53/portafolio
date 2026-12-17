import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { consumeAttempt, resetAttempts } from "@/lib/server/rate-limit";
import { clientIp, databaseFailure } from "@/lib/server/agents/api";
import { AGENT_RATE_LIMIT, PASSPHRASE_MAX_LENGTH, PASSPHRASE_MIN_LENGTH, redeemInvitation } from "@/lib/server/agents/auth";

export const prerender = false;

/** Canjea la invitacion de un solo uso y fija la frase de acceso del agente. El codigo viaja en el cuerpo, nunca en la URL. */
export const POST: APIRoute = async (context) => {
  const body = await readBody(context.request);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  const passphrase = body?.passphrase;
  if (!code || code.length > 128) return fail("Escribe el código de invitación.", 400);
  if (typeof passphrase !== "string" || passphrase.length < PASSPHRASE_MIN_LENGTH || passphrase.length > PASSPHRASE_MAX_LENGTH) {
    return fail(`La frase de acceso debe tener entre ${PASSPHRASE_MIN_LENGTH} y ${PASSPHRASE_MAX_LENGTH} caracteres.`, 400);
  }
  try {
    const key = `${AGENT_RATE_LIMIT.ipPrefix}${clientIp(context)}`;
    const limit = await consumeAttempt(key);
    const global = limit.allowed ? await consumeAttempt(AGENT_RATE_LIMIT.globalKey, AGENT_RATE_LIMIT.globalLimit) : limit;
    if (!global.allowed) {
      return fail("Demasiados intentos. Espera unos minutos antes de volver a intentarlo.", 429, { "Retry-After": String(global.retryAfterSeconds) });
    }
    const result = await redeemInvitation(code, passphrase);
    if (!result.ok) return fail("La invitación no es válida, ya se usó o ha caducado. Pide una nueva a Gabriel.", 400);
    await resetAttempts(key);
    return ok({ ok: true, handle: result.handle });
  } catch (error) {
    return databaseFailure(error);
  }
};
