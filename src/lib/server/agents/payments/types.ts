// Puerto de pagos registrados por Gabriel (manual y simulado). Stripe Checkout va por checkout.ts y el webhook.
import type { PaymentKind, PaymentProviderId, PaymentStatus } from "@/types/agents";

export interface PaymentCommand {
  /** Id estable generado por el cliente: reintentar con el mismo id nunca crea otro cobro. */
  paymentId: string;
  kind: PaymentKind;
  amountCents: number;
  commissionCents: number;
}

/** Lo que devuelve el proveedor. `providerRef` es unico por proveedor: UNIQUE(provider, provider_ref). */
export interface ProviderReceipt {
  providerRef: string;
  status: PaymentStatus;
  confirmedAt: string | null;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  /** true: sus filas se guardan con simulated = 1 y nunca cuentan como ingresos reales. */
  readonly simulated: boolean;
  readonly label: string;
  register(command: PaymentCommand): Promise<ProviderReceipt>;
}

/** El proveedor no esta disponible en este entorno (simulado en produccion, Stripe sin configurar...). */
export class PaymentProviderUnavailable extends Error {
  constructor(readonly providerId: PaymentProviderId, message: string) {
    super(message);
    this.name = "PaymentProviderUnavailable";
  }
}
