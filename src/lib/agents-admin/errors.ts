// Lectura de las respuestas de error de la API de Agentes del propietario (puras, sin fetch).

export type OwnerForbiddenReason = "owner_not_configured" | "not_owner";

export interface OwnerForbidden {
  reason: OwnerForbiddenReason;
  message: string;
  /** Solo con owner_not_configured: el id del propio usuario, para configurar AGENTS_OWNER_USER_ID. */
  userId: string | null;
}

/**
 * El servidor decide quien es el propietario. Aqui solo se interpreta su 403: un 403 sin uno de estos
 * codigos (Origin, pago simulado en produccion...) no significa que la seccion este reservada.
 */
export function ownerForbiddenFrom(status: number, body: unknown): OwnerForbidden | null {
  if (status !== 403 || !body || typeof body !== "object") return null;
  const { code, error, userId } = body as { code?: unknown; error?: unknown; userId?: unknown };
  if (code !== "owner_not_configured" && code !== "not_owner") return null;
  return {
    reason: code,
    message: typeof error === "string" ? error : "Esta sección está reservada al propietario.",
    userId: code === "owner_not_configured" && typeof userId === "string" ? userId : null,
  };
}

const STALE_CODES = new Set(["version_conflict", "revision_conflict", "invalid_state"]);

/** 409 por datos desactualizados: hay que recargar antes de volver a intentarlo. */
export const isConflict = (status: number, code: string | undefined) => status === 409 && code !== undefined && STALE_CODES.has(code);
