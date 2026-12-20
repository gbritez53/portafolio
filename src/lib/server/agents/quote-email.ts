// E-mail providers for sending quotes (S11). Real sending is DISABLED: no provider is contracted, so production
// answers `email_disabled` and nothing leaves the server. Preview and local development use the simulated provider,
// which never sends anything. No network call exists in this module.
//
// To enable real sending later (Gabriel's decision, see docs/quote-email.md):
//   1. add an adapter to PROVIDER_ADAPTERS below (key = QUOTE_EMAIL_PROVIDER value) that calls the provider's API or
//      SMTP with the server-side secret QUOTE_EMAIL_API_KEY and passes `idempotencyKey` as the provider's idempotency
//      key when it supports one;
//   2. set QUOTE_EMAIL_PROVIDER, QUOTE_EMAIL_API_KEY and QUOTE_EMAIL_ENABLED=true as Vercel server env vars (Production).
// Only verified production ever selects a real provider.
import { createHash } from "node:crypto";
import { currentEnvironment, type DeploymentEnvironment } from "@/lib/server/environment";
import { INTEGRATION_STATE_LABELS, type IntegrationState, type IntegrationStatus } from "@/types/agents";

/** Commercial sender of quote e-mails (single place). */
export const QUOTE_EMAIL_SENDER = { name: "Vera | Diseño Creativo", address: "vera-discreativo@dotmail.com" } as const;
export const QUOTE_EMAIL_FROM = `${QUOTE_EMAIL_SENDER.name} <${QUOTE_EMAIL_SENDER.address}>`;
export const QUOTE_EMAIL_BRAND = "Diseño Creativo";

export const EMAIL_DISABLED_MESSAGE = "El envío real de correos está desactivado hasta que Gabriel lo configure.";

export interface QuoteEmailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachment: { filename: string; content: Uint8Array; contentType: string };
  /** Stable per attempt: a provider adapter forwards it as its idempotency key so a retried call is not sent twice. */
  idempotencyKey?: string;
}

export type QuoteEmailResult = { ok: true; messageId: string } | { ok: false; error: string; retryable: boolean };

export interface QuoteEmailProvider {
  send(message: QuoteEmailMessage): Promise<QuoteEmailResult>;
}

/** Never sends: returns a deterministic id derived from the message, so the same attempt always gets the same id. */
export const simulatedProvider: QuoteEmailProvider = {
  async send(message) {
    const hash = createHash("sha256");
    for (const part of [message.idempotencyKey ?? "", message.from, message.to, message.subject, message.text, message.attachment.filename]) hash.update(`${part}\u0000`);
    hash.update(message.attachment.content);
    return { ok: true, messageId: `sim_${hash.digest("hex").slice(0, 24)}` };
  },
};

/** Stand-in for the real provider while sending is disabled: refuses every message, sends nothing. */
export const disabledProvider: QuoteEmailProvider = {
  async send() {
    return { ok: false, error: EMAIL_DISABLED_MESSAGE, retryable: false };
  },
};

/** Server env vars that decide real sending. The API key value is only passed to an adapter, never returned. */
export interface QuoteEmailEnv {
  QUOTE_EMAIL_ENABLED?: string;
  QUOTE_EMAIL_PROVIDER?: string;
  QUOTE_EMAIL_API_KEY?: string;
}

/**
 * Real provider adapters by QUOTE_EMAIL_PROVIDER value. EMPTY ON PURPOSE: no provider is contracted. An adapter
 * receives the server-side API key and returns a provider; it must not log the key or the message body.
 */
const PROVIDER_ADAPTERS: Record<string, (config: { apiKey: string }) => QuoteEmailProvider> = {};

export type QuoteEmailSelection =
  | { mode: "simulated"; name: "simulated"; provider: QuoteEmailProvider }
  | { mode: "provider"; name: string; provider: QuoteEmailProvider }
  | { mode: "disabled"; reason: "environment_unverified" | "not_enabled" | "not_configured" };

export function readQuoteEmailEnv(): QuoteEmailEnv {
  return {
    QUOTE_EMAIL_ENABLED: import.meta.env.QUOTE_EMAIL_ENABLED,
    QUOTE_EMAIL_PROVIDER: import.meta.env.QUOTE_EMAIL_PROVIDER,
    QUOTE_EMAIL_API_KEY: import.meta.env.QUOTE_EMAIL_API_KEY,
  };
}

/**
 * Which provider sends quote e-mails here. Preview and development: always simulated (Preview never sends real
 * e-mail, whatever the env vars say). Unverified environment: disabled. Production: a real provider only if
 * QUOTE_EMAIL_ENABLED is exactly "true", QUOTE_EMAIL_PROVIDER names an adapter and its API key is set.
 */
export function selectQuoteEmailProvider(environment: DeploymentEnvironment = currentEnvironment(), env: QuoteEmailEnv = readQuoteEmailEnv()): QuoteEmailSelection {
  if (environment.name === "preview" || environment.name === "development") return { mode: "simulated", name: "simulated", provider: simulatedProvider };
  if (environment.name !== "production") return { mode: "disabled", reason: "environment_unverified" };
  if (env.QUOTE_EMAIL_ENABLED !== "true") return { mode: "disabled", reason: "not_enabled" };
  const name = env.QUOTE_EMAIL_PROVIDER?.trim() ?? "";
  const apiKey = env.QUOTE_EMAIL_API_KEY?.trim() ?? "";
  const adapter = Object.prototype.hasOwnProperty.call(PROVIDER_ADAPTERS, name) ? PROVIDER_ADAPTERS[name] : undefined;
  if (!adapter || !apiKey) return { mode: "disabled", reason: "not_configured" };
  return { mode: "provider", name, provider: adapter({ apiKey }) };
}

const REQUIREMENTS = "Para activarlo: elegir un proveedor de correo sin coste (plan gratuito de un proveedor o el SMTP del buzón), "
  + `autorizar el remitente ${QUOTE_EMAIL_SENDER.address} en ese proveedor (o usar el SMTP del propio buzón), `
  + "definir QUOTE_EMAIL_PROVIDER y la clave del proveedor QUOTE_EMAIL_API_KEY como variables de entorno del servidor en Vercel, "
  + "y QUOTE_EMAIL_ENABLED=true. Las claves nunca se comparten por chat.";

/** Owner integrations panel item for quote e-mail. Never includes env var values. */
export function emailIntegration(environment: DeploymentEnvironment = currentEnvironment(), env: QuoteEmailEnv = readQuoteEmailEnv()): IntegrationStatus {
  const base = { id: "email" as const, name: "Correo electrónico" };
  const make = (status: IntegrationState, statusLabel: string, description: string): IntegrationStatus => ({ ...base, status, statusLabel, description });
  const selection = selectQuoteEmailProvider(environment, env);
  if (selection.mode === "simulated") {
    return make("local_only", "Simulado (Preview)",
      `En Preview y en local el envío de presupuestos por correo es simulado: se guarda el intento con su PDF y no sale ningún correo. En producción está desactivado. ${REQUIREMENTS}`);
  }
  if (selection.mode === "provider") {
    return make("live_configured", INTEGRATION_STATE_LABELS.live_configured, `Los presupuestos se envían por correo desde ${QUOTE_EMAIL_FROM} mediante el proveedor configurado.`);
  }
  return make("disabled", "Desactivado en producción hasta configurar",
    `No se envían correos reales: el agente registra manualmente los envíos que hace por su cuenta. ${REQUIREMENTS}`);
}

/** Subject and plain-text body of a quote e-mail: the agent's short personal message plus a fixed closing line. */
export function quoteEmailContent(input: { number: string; message: string }): { subject: string; text: string } {
  return {
    subject: `Presupuesto ${input.number} · ${QUOTE_EMAIL_BRAND}`,
    text: `${input.message}\n\nAdjuntamos el presupuesto ${input.number} en PDF.\n\n${QUOTE_EMAIL_SENDER.name}`,
  };
}
