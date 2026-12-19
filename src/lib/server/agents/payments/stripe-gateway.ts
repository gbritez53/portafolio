// Stripe port: the checkout service and the webhook talk to this interface, never to the SDK directly.
// Production uses the SDK adapter (stripe-sdk.ts); tests install an in-memory fake (stripe-fake.ts).
import type { ReadyStripeConfig } from "@/lib/server/agents/payments/stripe-config";

export type CheckoutStatus = "open" | "complete" | "expired";
export type CheckoutPaymentStatus = "paid" | "unpaid" | "no_payment_required";

/** What this project reads from a Checkout Session. No card or bank data is ever mapped. */
export interface CheckoutSnapshot {
  id: string;
  status: CheckoutStatus;
  paymentStatus: CheckoutPaymentStatus;
  livemode: boolean;
  mode: string;
  amountTotal: number | null;
  currency: string | null;
  url: string | null;
  /** Unix seconds. */
  createdAt: number;
  expiresAt: number;
  clientReferenceId: string | null;
  metadata: Record<string, string>;
  paymentIntentId: string | null;
  /** PaymentIntent status, used to tell a failed async payment from one still processing. */
  paymentIntentStatus: string | null;
  /** Stripe fee and net amount from the balance transaction, when Stripe has already produced it. */
  feeCents: number | null;
  netCents: number | null;
}

export interface RefundSnapshot {
  id: string;
  amount: number;
  currency: string;
  status: string;
  paymentIntentId: string | null;
}

export interface CreateCheckoutInput {
  amountCents: number;
  productName: string;
  description: string;
  orderCode: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  /** Unix seconds; Stripe accepts 30 minutes to 24 hours from creation. */
  expiresAt: number;
  idempotencyKey: string;
}

/** A verified event, reduced to what the webhook needs. */
export interface VerifiedStripeEvent {
  id: string;
  type: string;
  livemode: boolean;
  /** Session id for checkout.session.*, charge id for charge.*. */
  objectId: string;
  /** PaymentIntent of a charge event. */
  paymentIntentId: string | null;
}

export interface StripeGateway {
  createCheckoutSession(input: CreateCheckoutInput): Promise<CheckoutSnapshot>;
  retrieveCheckoutSession(sessionId: string): Promise<CheckoutSnapshot>;
  expireCheckoutSession(sessionId: string): Promise<CheckoutSnapshot>;
  listRefunds(paymentIntentId: string): Promise<RefundSnapshot[]>;
  /** Cheapest authenticated call that needs the same permission the integration uses. */
  verifyConnection(): Promise<void>;
  /** Verifies Stripe-Signature over the raw body; throws StripeSignatureError when it does not match. */
  verifyEvent(rawBody: string, signature: string): Promise<VerifiedStripeEvent>;
}

/** Safe error: the message is for the panel; it never carries keys or raw Stripe payloads. */
export class StripeGatewayError extends Error {
  constructor(readonly code: "request_failed" | "authentication" | "not_found" | "invalid_state", message: string) {
    super(message);
    this.name = "StripeGatewayError";
  }
}

export class StripeSignatureError extends Error {
  constructor() {
    super("Firma de Stripe no válida.");
    this.name = "StripeSignatureError";
  }
}

type GatewayFactory = (config: ReadyStripeConfig) => StripeGateway;
let override: GatewayFactory | null = null;

/** Tests only: replace the SDK adapter. Pass null to restore it. */
export function setStripeGatewayFactory(factory: GatewayFactory | null): void {
  override = factory;
}

export async function getStripeGateway(config: ReadyStripeConfig): Promise<StripeGateway> {
  if (override) return override(config);
  const { createSdkGateway } = await import("@/lib/server/agents/payments/stripe-sdk");
  return createSdkGateway(config);
}
