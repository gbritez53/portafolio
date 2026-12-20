// Proveedor simulado: solo en entornos de prueba (Preview y desarrollo local). En Production y en un entorno no
// verificado se niega siempre.
// Sus filas llevan provider = 'simulated' y simulated = 1 (CHECK en la tabla) y quedan fuera de las metricas reales.
import { currentEnvironment } from "@/lib/server/environment";
import { PAYMENT_PROVIDER_LABELS } from "@/types/agents";
import { PaymentProviderUnavailable, type PaymentProvider } from "@/lib/server/agents/payments/types";

export const SIMULATION_DISABLED_MESSAGE = "El pago simulado solo está disponible en Preview y en desarrollo local; en producción está desactivado.";

/** Se evalua en cada llamada con el entorno del servidor (los mismos entornos que crean pedidos de prueba). */
export const isSimulationAllowed = () => currentEnvironment().sandboxOrders;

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
