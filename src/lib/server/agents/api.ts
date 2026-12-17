// Utilidades de la API de agentes: errores con codigo, validacion de entradas y generacion de codigos legibles.
import { randomBytes } from "node:crypto";
import { json, noStore } from "@/lib/api-response";
import { fail, isUuid } from "@/lib/server/http";
import { TursoConfigurationError } from "@/lib/turso";

/** Error con un codigo estable que la UI puede interpretar (`approval_required`, `version_conflict`...). */
export function failCode(error: string, status: number, code: string): Response {
  return json({ error, code }, { status, headers: noStore });
}

export const versionConflict = () =>
  failCode("Otro cambio se guardó antes que el tuyo. Recarga los datos y vuelve a intentarlo.", 409, "version_conflict");

export const notFound = (what: string) => failCode(`${what} no existe o no está asignado a tu agente.`, 404, "not_found");

export const idInUse = () => failCode("Ese identificador ya está en uso. Genera uno nuevo.", 409, "id_conflict");

export const noAgent = () => fail("Inicia sesión en el espacio de trabajo para continuar.", 401);

export function databaseFailure(error: unknown): Response {
  if (error instanceof TursoConfigurationError) return fail("Turso no está configurado.", 503);
  console.error("Agent API database error:", error instanceof Error ? error.message : "unknown");
  return fail("No se pudo acceder a los datos. Inténtalo de nuevo.", 503);
}

export const nowIso = () => new Date().toISOString();

export const isVersion = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

/** Texto opcional: undefined -> "", string dentro del limite -> recortado; cualquier otra cosa -> null (invalido). */
export function optionalText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) return null;
  return value.trim();
}

export function requiredText(value: unknown, max: number): string | null {
  const text = optionalText(value, max);
  return text ? text : null;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** URL opcional http(s): "" si falta; null si es invalida. */
export function optionalUrl(value: unknown, max = 2048): string | null {
  const text = optionalText(value, max);
  if (text === null) return null;
  return !text || isHttpUrl(text) ? text : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const isEnum = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value);

export const isCents = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1_000_000_000;

export { isUuid };

// 32 simbolos sin caracteres ambiguos: 256 es multiplo de 32, asi que no hay sesgo.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Codigo legible y unico en la practica (la columna tiene UNIQUE): P-2026-7K3QF2. */
export function readableCode(prefix: string, date = new Date()): string {
  const suffix = Array.from(randomBytes(6), (byte) => ALPHABET[byte % 32]).join("");
  return `${prefix}-${date.getUTCFullYear()}-${suffix}`;
}

/** IP del cliente para el rate limit; si el adaptador no la expone se usa la cabecera del proxy. */
export function clientIp(context: { request: Request; clientAddress?: string }): string {
  try {
    if (context.clientAddress) return context.clientAddress;
  } catch {
    // Astro lanza si el adaptador no conoce la IP.
  }
  return context.request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}
