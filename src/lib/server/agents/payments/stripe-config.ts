// Stripe configuration, read from the server environment on every call. Secrets never leave this module in
// messages: errors name the variable, never its value.
import { createHash } from "node:crypto";
import { currentEnvironment } from "@/lib/server/environment";

export type StripeMode = "test" | "live";

export type StripeConfigErrorCode =
  | "invalid_mode"
  | "invalid_secret_key"
  | "key_mode_mismatch"
  | "live_requires_production"
  | "missing_webhook_secret"
  | "invalid_webhook_secret"
  | "missing_site_url"
  | "invalid_site_url";

export type StripeConfig =
  | { status: "not_configured"; mode: StripeMode }
  | { status: "error"; mode: StripeMode; code: StripeConfigErrorCode; message: string }
  | { status: "ready"; mode: StripeMode; secretKey: string; webhookSecret: string; siteUrl: string; keyFingerprint: string };

export type ReadyStripeConfig = Extract<StripeConfig, { status: "ready" }>;

export interface StripeEnv {
  secretKey?: string;
  webhookSecret?: string;
  mode?: string;
  siteUrl?: string;
}

const MESSAGES: Record<StripeConfigErrorCode, string> = {
  invalid_mode: "STRIPE_MODE debe ser test o live.",
  invalid_secret_key: "STRIPE_SECRET_KEY no es una clave secreta de Stripe (sk_ o rk_).",
  key_mode_mismatch: "La clave de STRIPE_SECRET_KEY no corresponde al modo seleccionado en STRIPE_MODE.",
  live_requires_production: "Las claves live solo se pueden usar en el entorno Production de Vercel (VERCEL_ENV=production).",
  missing_webhook_secret: "Falta STRIPE_WEBHOOK_SECRET.",
  invalid_webhook_secret: "STRIPE_WEBHOOK_SECRET no es un secreto de webhook de Stripe (whsec_).",
  missing_site_url: "Falta PUBLIC_SITE_URL para las páginas de éxito y cancelación.",
  invalid_site_url: "PUBLIC_SITE_URL no es una URL válida (en modo live debe usar https).",
};

const KEY_PATTERN = /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/;

const fail = (mode: StripeMode, code: StripeConfigErrorCode): StripeConfig => ({ status: "error", mode, code, message: MESSAGES[code] });

/** Short, non-reversible id of the key: detects a key change (e.g. to invalidate a past verification). */
export const keyFingerprint = (secretKey: string) => createHash("sha256").update(secretKey).digest("hex").slice(0, 16);

/** Pure evaluation: `liveAllowed` comes from the runtime (VERCEL_ENV, see environment.ts), never from the client. */
export function evaluateStripeConfig(env: StripeEnv, liveAllowed: boolean): StripeConfig {
  const rawMode = env.mode?.trim() || "test";
  const mode: StripeMode = rawMode === "live" ? "live" : "test";
  const secretKey = env.secretKey?.trim() ?? "";
  if (!secretKey) return rawMode === "test" || rawMode === "live" ? { status: "not_configured", mode } : fail(mode, "invalid_mode");
  if (rawMode !== "test" && rawMode !== "live") return fail(mode, "invalid_mode");

  const match = KEY_PATTERN.exec(secretKey);
  if (!match) return fail(mode, "invalid_secret_key");
  if (match[2] !== mode) return fail(mode, "key_mode_mismatch");
  if (mode === "live" && !liveAllowed) return fail(mode, "live_requires_production");

  const webhookSecret = env.webhookSecret?.trim() ?? "";
  if (!webhookSecret) return fail(mode, "missing_webhook_secret");
  if (!/^whsec_[A-Za-z0-9]+$/.test(webhookSecret)) return fail(mode, "invalid_webhook_secret");

  const site = env.siteUrl?.trim() ?? "";
  if (!site) return fail(mode, "missing_site_url");
  let url: URL;
  try {
    url = new URL(site);
  } catch {
    return fail(mode, "invalid_site_url");
  }
  if (url.protocol !== "https:" && (mode === "live" || url.protocol !== "http:")) return fail(mode, "invalid_site_url");

  return { status: "ready", mode, secretKey, webhookSecret, siteUrl: url.origin, keyFingerprint: keyFingerprint(secretKey) };
}

/** Current configuration of this server. */
export function readStripeConfig(): StripeConfig {
  return evaluateStripeConfig(
    {
      secretKey: import.meta.env.STRIPE_SECRET_KEY,
      webhookSecret: import.meta.env.STRIPE_WEBHOOK_SECRET,
      mode: import.meta.env.STRIPE_MODE,
      siteUrl: import.meta.env.PUBLIC_SITE_URL,
    },
    currentEnvironment().liveAllowed,
  );
}
