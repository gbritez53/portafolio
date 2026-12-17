import type { APIRoute } from "astro";
import { ok } from "@/lib/server/http";
import { requireOwner } from "@/lib/server/agents/owner";
import { isSimulationAllowed } from "@/lib/server/agents/payments";
import { INTEGRATION_STATE_LABELS, type IntegrationState, type IntegrationStatus } from "@/types/agents";

export const prerender = false;

const item = (id: IntegrationStatus["id"], name: string, status: IntegrationState, description: string): IntegrationStatus =>
  ({ id, name, status, statusLabel: INTEGRATION_STATE_LABELS[status], description });

/** Estado honesto de las integraciones: descripcion estatica, sin consultar servicios externos. */
export const GET: APIRoute = async ({ locals }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  return ok({
    integrations: [
      item("simulated_payments", "Pagos simulados", isSimulationAllowed() ? "local_only" : "disabled",
        "Proveedor de pagos de prueba. Solo funciona en local; sus cobros se marcan como simulados y nunca cuentan como ingresos reales."),
      item("stripe", "Stripe Checkout", "not_configured",
        "Preparado como proveedor de pagos futuro. Necesitará su propia ruta de webhook con verificación de firma."),
      item("email", "Correo electrónico", "not_configured", "No se envían correos desde el sistema: Dot registra los contactos que hace por su cuenta."),
      item("contact_form", "Formulario web", "not_connected", "Las solicitudes del formulario todavía no crean oportunidades automáticamente."),
      item("file_storage", "Archivos privados", "not_configured", "Los entregables son referencias (nombre y enlace o descripción); aún no se suben archivos."),
    ],
  });
};
