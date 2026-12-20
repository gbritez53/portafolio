// Owner view of the integrations. Stripe reports its real configuration plus the last connection check of the
// current key; nothing here ever returns a key, the webhook secret or the key fingerprint.
import { getTurso } from "@/lib/turso";
import { nowIso } from "@/lib/server/agents/api";
import { isSimulationAllowed } from "@/lib/server/agents/payments";
import { readStripeConfig, type ReadyStripeConfig, type StripeConfig } from "@/lib/server/agents/payments/stripe-config";
import { getStripeGateway, StripeGatewayError } from "@/lib/server/agents/payments/stripe-gateway";
import { AGENT_TIMEZONE, INTEGRATION_STATE_LABELS, type IntegrationState, type IntegrationStatus } from "@/types/agents";

const STRIPE = "stripe";
type GatewayErrorCode = StripeGatewayError["code"];

/** Panel copy for a failed check, by stored error code (the raw Stripe message is never stored). */
const CHECK_ERRORS: Record<GatewayErrorCode, string> = {
  authentication: "Stripe ha rechazado la clave configurada o le faltan permisos.",
  request_failed: "No se ha podido contactar con Stripe. Inténtalo de nuevo en unos minutos.",
  not_found: "Stripe no ha reconocido la petición de comprobación.",
  invalid_state: "Stripe no ha aceptado la petición de comprobación.",
};
const checkError = (code: string) => CHECK_ERRORS[code as GatewayErrorCode] ?? CHECK_ERRORS.request_failed;

const checkedAtFormat = new Intl.DateTimeFormat("es-ES", { timeZone: AGENT_TIMEZONE, dateStyle: "medium", timeStyle: "short" });

interface StripeCheck {
  ok: boolean;
  errorCode: string;
  checkedAt: string;
}

const item = (id: IntegrationStatus["id"], name: string, status: IntegrationState, description: string, extra: Partial<IntegrationStatus> = {}): IntegrationStatus =>
  ({ id, name, status, statusLabel: INTEGRATION_STATE_LABELS[status], description, ...extra });

/** Last check of this exact key and mode; a check of another key (or mode) does not count. */
async function lastCheck(config: ReadyStripeConfig): Promise<StripeCheck | null> {
  const result = await (await getTurso()).execute({
    sql: "SELECT ok, error_code, checked_at FROM agent_integration_checks WHERE integration = ? AND mode = ? AND key_fingerprint = ?",
    args: [STRIPE, config.mode, config.keyFingerprint],
  });
  const row = result.rows[0];
  return row ? { ok: Number(row.ok) === 1, errorCode: String(row.error_code), checkedAt: String(row.checked_at) } : null;
}

/** Pure mapping from the configuration and the last check of the current key to the panel item. */
export function stripeIntegration(config: StripeConfig, check: StripeCheck | null): IntegrationStatus {
  const name = "Stripe Checkout";
  if (config.status === "not_configured") {
    return item("stripe", name, "not_configured",
      "Falta STRIPE_SECRET_KEY en las variables de entorno del servidor. Mientras no esté configurado, Vera no puede generar enlaces de pago.",
      { statusLabel: "Sin configurar", canVerify: false, checkedAt: null });
  }
  if (config.status === "error") {
    return item("stripe", name, "config_error", `${config.message} Corrígelo en las variables de entorno del servidor; Vera no puede generar enlaces de pago.`,
      { canVerify: false, checkedAt: null });
  }

  const live = config.mode === "live";
  const parts = [
    live ? "Modo producción: los cobros son reales." : "Modo pruebas: los cobros no cuentan como ingresos reales.",
    `URL del webhook para configurar en Stripe: ${config.siteUrl}/api/webhooks/stripe`,
  ];
  const extra = { canVerify: true, checkedAt: check?.checkedAt ?? null };
  if (!check) parts.push("Conexión sin verificar con la clave actual.");
  else {
    const when = `Última comprobación: ${checkedAtFormat.format(new Date(check.checkedAt))}.`;
    if (!check.ok) return item("stripe", name, "config_error", [...parts, `La última comprobación falló: ${checkError(check.errorCode)}`, when].join(" "), extra);
    parts.push(live ? "Conexión verificada." : "Conexión verificada con la clave actual.", when);
  }
  const status: IntegrationState = live ? "live_configured" : check?.ok ? "test_verified" : "test_configured";
  return item("stripe", name, status, parts.join(" "), extra);
}

/** Stripe as the agent may know it: the panel state and the key mode, never the key or the webhook secret. */
export async function loadStripeStatus(): Promise<{ state: IntegrationState; mode: "test" | "live" | null }> {
  const config = readStripeConfig();
  const check = config.status === "ready" ? await lastCheck(config) : null;
  return { state: stripeIntegration(config, check).status, mode: config.status === "ready" ? config.mode : null };
}

export async function loadIntegrations(): Promise<IntegrationStatus[]> {
  const config = readStripeConfig();
  const check = config.status === "ready" ? await lastCheck(config) : null;
  return [
    item("simulated_payments", "Pagos simulados", isSimulationAllowed() ? "local_only" : "disabled",
      "Proveedor de pagos de prueba. Solo funciona en Preview y en local, sobre pedidos de prueba; sus cobros se marcan como simulados y nunca cuentan como ingresos reales."),
    stripeIntegration(config, check),
    item("email", "Correo electrónico", "not_configured", "No se envían correos desde el sistema: Dot registra los contactos que hace por su cuenta."),
    item("contact_form", "Formulario web", "not_connected", "Las solicitudes del formulario todavía no crean oportunidades automáticamente."),
    item("file_storage", "Archivos privados", "not_configured", "Los entregables son referencias (nombre y enlace o descripción); aún no se suben archivos."),
  ];
}

export type StripeVerification =
  | { ready: false; message: string }
  | { ready: true; verified: true }
  | { ready: true; verified: false; error: string };

/** Runs one authenticated Stripe call with the current key and stores the outcome for this key and mode. */
export async function verifyStripeConnection(): Promise<StripeVerification> {
  const config = readStripeConfig();
  if (config.status === "not_configured") return { ready: false, message: "Stripe no está configurado: falta STRIPE_SECRET_KEY en el servidor." };
  if (config.status === "error") return { ready: false, message: config.message };

  let errorCode: GatewayErrorCode | "" = "";
  let message = "";
  try {
    await (await getStripeGateway(config)).verifyConnection();
  } catch (error) {
    // Only the gateway's own safe messages reach the panel; anything else gets the generic copy.
    errorCode = error instanceof StripeGatewayError ? error.code : "request_failed";
    message = error instanceof StripeGatewayError ? error.message : checkError(errorCode);
  }
  await (await getTurso()).execute({
    sql: `INSERT INTO agent_integration_checks (integration, mode, key_fingerprint, ok, error_code, checked_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (integration, mode) DO UPDATE SET key_fingerprint = excluded.key_fingerprint, ok = excluded.ok,
            error_code = excluded.error_code, checked_at = excluded.checked_at`,
    args: [STRIPE, config.mode, config.keyFingerprint, errorCode ? 0 : 1, errorCode, nowIso()],
  });
  return errorCode ? { ready: true, verified: false, error: message } : { ready: true, verified: true };
}
