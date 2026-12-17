// Proveedor simulado: exclusivamente para pruebas locales. En produccion se niega siempre.
// Sus filas llevan provider = 'simulated' y simulated = 1 (CHECK en la tabla) y quedan fuera de las metricas reales.
import { PAYMENT_PROVIDER_LABELS } from "@/types/agents";
import { PaymentProviderUnavailable, type PaymentProvider } from "@/lib/server/agents/payments/types";

export const SIMULATION_DISABLED_MESSAGE = "El pago simulado solo está disponible en pruebas locales; en producción está desactivado.";

/** Se evalua en cada llamada: nunca se decide con datos del cliente. */
export const isSimulationAllowed = () => !import.meta.env.PROD;

export function assertSimulationAllowed(): void {
  if (!isSimulationAllowed()) throw new PaymentProviderUnavailable("simulated", SIMULATION_DISABLED_MESSAGE);
}

export const simulatedProvider: PaymentProvider = {
  id: "simulated",
  simulated: true,
  label: PAYMENT_PROVIDER_LABELS.simulated,
  async register(command) {
    assertSimulationAllowed();
    return { providerRef: `sim_${command.paymentId}`, status: "confirmed", confirmedAt: new Date().toISOString() };
  },
};
