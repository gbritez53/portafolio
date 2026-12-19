// Fabrica de proveedores y registro idempotente de cobros y devoluciones.
import { PaymentProviderUnavailable, type PaymentProvider } from "@/lib/server/agents/payments/types";
import { manualProvider } from "@/lib/server/agents/payments/manual";
import { assertSimulationAllowed, simulatedProvider } from "@/lib/server/agents/payments/simulated";
import type { PaymentProviderId } from "@/types/agents";

export * from "@/lib/server/agents/payments/types";
export { isSimulationAllowed, SIMULATION_DISABLED_MESSAGE } from "@/lib/server/agents/payments/simulated";
export { recordPayment, type RecordPaymentInput, type RecordPaymentResult } from "@/lib/server/agents/payments/record";

/** Devuelve el proveedor o lanza PaymentProviderUnavailable (simulado en produccion, Stripe sin configurar). */
export function getPaymentProvider(id: PaymentProviderId): PaymentProvider {
  switch (id) {
    case "manual":
      return manualProvider;
    case "simulated":
      assertSimulationAllowed();
      return simulatedProvider;
    case "stripe":
      throw new PaymentProviderUnavailable("stripe", "Los cobros de Stripe los confirma solo Stripe; no se registran a mano.");
  }
}
