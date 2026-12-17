// Proveedor manual: Gabriel confirma un cobro real recibido fuera del sistema (transferencia, Bizum...).
import { PAYMENT_PROVIDER_LABELS } from "@/types/agents";
import type { PaymentProvider } from "@/lib/server/agents/payments/types";

export const manualProvider: PaymentProvider = {
  id: "manual",
  simulated: false,
  label: PAYMENT_PROVIDER_LABELS.manual,
  async register(command) {
    return { providerRef: `manual_${command.paymentId}`, status: "confirmed", confirmedAt: new Date().toISOString() };
  },
};
