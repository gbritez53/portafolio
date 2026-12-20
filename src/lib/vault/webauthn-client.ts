// Envoltorio de @simplewebauthn/browser con PRF. Reglas del spike:
// - La libreria no convierte base64url -> buffer en `extensions`: ponemos prf.eval.first (Uint8Array) aqui.
// - clientExtensionResults vuelve crudo (ArrayBuffer): se extrae el PRF y se quita antes de enviar el JSON.
// - La salida PRF y las claves derivadas NUNCA salen del navegador.
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { getPrfSalt, randomBytes } from "./crypto";
import { bytesToBase64Url } from "./encoding";

export type PasskeyErrorCode =
  | "CANCELLED"
  | "ALREADY_REGISTERED"
  | "RP_ID_MISMATCH"
  | "UNSUPPORTED"
  | "AUTHENTICATOR_INCOMPATIBLE"
  | "AUTHENTICATOR_ERROR"
  | "ABORTED"
  | "INVALID_OPTIONS"
  | "FAILED";

/** Which ceremony failed: the registration, the follow-up assertion that reads the PRF, or an unlock. */
export type PasskeyStage = "registration" | "prf" | "authentication";

/**
 * What is known about a failure, limited to safe fields: never the challenge, credential ids, PRF output,
 * keys or the recovery code. `libraryCode` is SimpleWebAuthn's WebAuthnError code when it gave one.
 */
export interface PasskeyDiagnostic {
  stage: PasskeyStage;
  errorName: string;
  libraryCode?: string;
  rpId?: string;
  hostname?: string;
  prfEnabled?: boolean;
}

export interface PasskeyRunOptions {
  /** Set by the server outside Production: append the diagnostic to the message and log it. */
  diagnostics?: boolean;
}

export class PasskeyError extends Error {
  readonly code: PasskeyErrorCode;
  readonly diagnostic?: PasskeyDiagnostic;
  constructor(code: PasskeyErrorCode, message: string, diagnostic?: PasskeyDiagnostic) {
    super(message);
    this.name = "PasskeyError";
    this.code = code;
    this.diagnostic = diagnostic;
  }
}

const MESSAGES: Record<PasskeyErrorCode, string> = {
  CANCELLED: "Cancelaste la operación o se agotó el tiempo.",
  ALREADY_REGISTERED: "Esta passkey ya está registrada en este dispositivo.",
  RP_ID_MISMATCH: "Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS.",
  UNSUPPORTED: "Este navegador no permite usar passkeys en esta página.",
  AUTHENTICATOR_INCOMPATIBLE: "Este autenticador no admite lo que pide la passkey (verificación de usuario o algoritmo). Prueba con otro.",
  AUTHENTICATOR_ERROR: "El autenticador no pudo completar la operación. Inténtalo de nuevo o prueba con otro.",
  ABORTED: "La operación con la passkey se interrumpió. Inténtalo de nuevo.",
  INVALID_OPTIONS: "La configuración de la passkey recibida no es válida.",
  FAILED: "No se pudo completar la operación con la passkey.",
};

const PRF_PREFIX = "La passkey se creó, pero no se pudo leer su clave de cifrado (PRF).";

const CODE_BY_ERROR_NAME: Record<string, PasskeyErrorCode> = {
  NotAllowedError: "CANCELLED",
  InvalidStateError: "ALREADY_REGISTERED",
  SecurityError: "RP_ID_MISMATCH",
  NotSupportedError: "AUTHENTICATOR_INCOMPATIBLE",
  ConstraintError: "AUTHENTICATOR_INCOMPATIBLE",
  UnknownError: "AUTHENTICATOR_ERROR",
  AbortError: "ABORTED",
  TypeError: "INVALID_OPTIONS",
};

interface Ceremony {
  stage: PasskeyStage;
  rpId?: string;
  prfEnabled?: boolean;
  diagnostics?: boolean;
}

function currentHostname(): string | undefined {
  return typeof location === "undefined" ? undefined : location.hostname;
}

function describeDiagnostic(diagnostic: PasskeyDiagnostic): string {
  const parts = [`etapa=${diagnostic.stage}`, `error=${diagnostic.errorName}`];
  if (diagnostic.libraryCode) parts.push(`código=${diagnostic.libraryCode}`);
  if (diagnostic.rpId) parts.push(`rpId=${diagnostic.rpId}`);
  if (diagnostic.hostname) parts.push(`host=${diagnostic.hostname}`);
  if (diagnostic.prfEnabled !== undefined) parts.push(`prf.enabled=${diagnostic.prfEnabled}`);
  return ` [diagnóstico: ${parts.join(", ")}]`;
}

function passkeyError(code: PasskeyErrorCode, errorName: string, ceremony: Ceremony, libraryCode?: string): PasskeyError {
  const diagnostic: PasskeyDiagnostic = { stage: ceremony.stage, errorName };
  if (libraryCode) diagnostic.libraryCode = libraryCode;
  if (ceremony.rpId) diagnostic.rpId = ceremony.rpId;
  const hostname = currentHostname();
  if (hostname) diagnostic.hostname = hostname;
  if (ceremony.prfEnabled !== undefined) diagnostic.prfEnabled = ceremony.prfEnabled;

  let message = MESSAGES[code];
  if (ceremony.stage === "prf") message = `${PRF_PREFIX} ${message}`;
  if (ceremony.diagnostics) {
    message += describeDiagnostic(diagnostic);
    console.warn("[passkey]", diagnostic);
  }
  return new PasskeyError(code, message, diagnostic);
}

function toPasskeyError(reason: unknown, ceremony: Ceremony): PasskeyError {
  if (reason instanceof PasskeyError) return reason;
  const errorName = reason && typeof reason === "object" && typeof (reason as { name?: unknown }).name === "string"
    ? (reason as { name: string }).name
    : "unknown";
  const rawCode = reason && typeof reason === "object" ? (reason as { code?: unknown }).code : undefined;
  const libraryCode = typeof rawCode === "string" ? rawCode : undefined;
  return passkeyError(CODE_BY_ERROR_NAME[errorName] ?? "FAILED", errorName, ceremony, libraryCode);
}

/** Checks what the browser would reject anyway, before asking the user to touch the authenticator. */
function assertCanRun(ceremony: Ceremony): void {
  if (!browserSupportsWebAuthn()) throw passkeyError("UNSUPPORTED", "WebAuthnUnavailable", ceremony);
  const hostname = currentHostname();
  const { rpId } = ceremony;
  if (hostname && rpId && hostname !== rpId && !hostname.endsWith(`.${rpId}`)) {
    throw passkeyError("RP_ID_MISMATCH", "RpIdMismatch", ceremony);
  }
}

interface ClientResults {
  prf?: { enabled?: boolean; results?: { first?: BufferSource } };
}

/** Salida PRF (`prf.results.first`) como bytes, o null si el autenticador no la dio. */
export function extractPrfFirst(clientExtensionResults: unknown): Uint8Array | null {
  const first = (clientExtensionResults as ClientResults | undefined)?.prf?.results?.first;
  if (!first) return null;
  const bytes = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  return bytes.length > 0 ? new Uint8Array(bytes) : null;
}

/** Deja solo `prf.enabled` en clientExtensionResults: el servidor no necesita (ni debe ver) nada mas. */
export function sanitizeResponse<T extends { clientExtensionResults?: unknown }>(response: T): T {
  const enabled = (response.clientExtensionResults as ClientResults | undefined)?.prf?.enabled;
  return { ...response, clientExtensionResults: enabled === undefined ? {} : { prf: { enabled } } };
}

async function withPrfEval<T extends { extensions?: object }>(options: T): Promise<T> {
  const first = await getPrfSalt();
  return { ...options, extensions: { ...options.extensions, prf: { eval: { first } } } };
}

export interface PasskeyRegistration {
  /** Respuesta lista para enviar al servidor (sin la salida PRF). */
  response: RegistrationResponseJSON;
  /** Salida PRF, o null si el autenticador no la ofrece (el codigo de recuperacion sera el unico acceso). */
  prfFirst: Uint8Array | null;
}

export interface PasskeyAssertion {
  response: AuthenticationResponseJSON;
  prfFirst: Uint8Array | null;
}

export async function getAssertion(options: PublicKeyCredentialRequestOptionsJSON, run: PasskeyRunOptions = {}): Promise<PasskeyAssertion> {
  return assertWith(options, { stage: "authentication", rpId: options.rpId, diagnostics: run.diagnostics });
}

async function assertWith(options: PublicKeyCredentialRequestOptionsJSON, ceremony: Ceremony): Promise<PasskeyAssertion> {
  try {
    assertCanRun(ceremony);
    const response = await startAuthentication({ optionsJSON: await withPrfEval(options) });
    return { response: sanitizeResponse(response), prfFirst: extractPrfFirst(response.clientExtensionResults) };
  } catch (reason) {
    throw toPasskeyError(reason, ceremony);
  }
}

/**
 * Crea la passkey pidiendo PRF. Safari puede no devolver la salida en create(): si el
 * autenticador no declara `prf.enabled === false`, hace un get() inmediato con la passkey nueva.
 */
export async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON, run: PasskeyRunOptions = {}): Promise<PasskeyRegistration> {
  const ceremony: Ceremony = { stage: "registration", rpId: options.rp.id, diagnostics: run.diagnostics };
  let response: RegistrationResponseJSON;
  try {
    assertCanRun(ceremony);
    response = await startRegistration({ optionsJSON: await withPrfEval(options) });
  } catch (reason) {
    throw toPasskeyError(reason, ceremony);
  }

  let prfFirst = extractPrfFirst(response.clientExtensionResults);
  const enabled = (response.clientExtensionResults as ClientResults | undefined)?.prf?.enabled;
  if (!prfFirst && enabled !== false) {
    const followUp = await assertWith({
      // Challenge local: solo se usa para obtener el PRF, la respuesta se descarta.
      challenge: bytesToBase64Url(randomBytes(32)),
      rpId: options.rp.id,
      allowCredentials: [{ id: response.id, type: "public-key", transports: response.response.transports }],
      userVerification: "required",
    }, { stage: "prf", rpId: options.rp.id, prfEnabled: enabled, diagnostics: run.diagnostics });
    prfFirst = followUp.prfFirst;
  }
  return { response: sanitizeResponse(response), prfFirst };
}
