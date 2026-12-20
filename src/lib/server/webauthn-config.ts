// Configuracion de WebAuthn (solo servidor). En dev cae a localhost; en produccion exige las variables.
export interface WebAuthnConfig {
  rpID: string;
  rpName: string;
  origins: string[];
}

export class WebAuthnConfigError extends Error {
  constructor() {
    super("WebAuthn no está configurado (WEBAUTHN_RP_ID y WEBAUTHN_ORIGINS)");
    this.name = "WebAuthnConfigError";
  }
}

interface WebAuthnEnv {
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_RP_NAME?: string;
  WEBAUTHN_ORIGINS?: string;
}

const DEV_RP_ID = "localhost";
const DEV_ORIGIN = "http://localhost:4321";
const DEFAULT_RP_NAME = "Panel privado";

export function resolveWebAuthnConfig(env: WebAuthnEnv, isDev: boolean): WebAuthnConfig {
  const rpID = env.WEBAUTHN_RP_ID?.trim() || (isDev ? DEV_RP_ID : "");
  const origins = (env.WEBAUTHN_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (isDev && origins.length === 0) origins.push(DEV_ORIGIN);
  if (!rpID || origins.length === 0) throw new WebAuthnConfigError();
  return { rpID, rpName: env.WEBAUTHN_RP_NAME?.trim() || DEFAULT_RP_NAME, origins };
}

export function getWebAuthnConfig(): WebAuthnConfig {
  return resolveWebAuthnConfig(import.meta.env, import.meta.env.DEV);
}

export type OriginProblem = { reason: "origin_not_allowed" | "rp_id_mismatch" };

/** The message for a page whose origin or host does not match WEBAUTHN_ORIGINS / WEBAUTHN_RP_ID. */
export const ORIGIN_NOT_ALLOWED_MESSAGE =
  "Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS.";

/**
 * Checks, before a ceremony starts, the page origin the request comes from (the middleware already
 * made it equal to the site origin) against the configuration. The browser would reject a host the RP
 * ID does not cover, and verification would reject an origin outside WEBAUTHN_ORIGINS, but only after
 * the user has touched the authenticator and with a generic error. Without Origin, the middleware decides.
 */
export function checkWebAuthnOrigin(config: WebAuthnConfig, origin: string | null): OriginProblem | null {
  if (!origin) return null;
  if (!config.origins.includes(origin)) return { reason: "origin_not_allowed" };
  let hostname: string;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return { reason: "origin_not_allowed" };
  }
  const covered = hostname === config.rpID || hostname.endsWith(`.${config.rpID}`);
  return covered ? null : { reason: "rp_id_mismatch" };
}

export type VerificationFailure = "origin" | "rp_id" | "challenge" | "user_verification" | "other";

/**
 * Which check a SimpleWebAuthn verification failed, for logs. Only the category leaves this function:
 * the library message can carry the challenge.
 */
export function classifyVerificationError(error: unknown): VerificationFailure {
  const message = error instanceof Error ? error.message : "";
  if (/response origin/i.test(message)) return "origin";
  if (/RP ID/.test(message)) return "rp_id";
  if (/challenge/i.test(message)) return "challenge";
  if (/user verification/i.test(message)) return "user_verification";
  return "other";
}

/** Technical passkey diagnostics are shown in Preview and local development, never in Production. */
export function webAuthnDiagnosticsEnabled(environment: { name: string }): boolean {
  return environment.name === "preview" || environment.name === "development";
}
