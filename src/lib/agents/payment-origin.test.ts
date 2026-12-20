import { describe, expect, it } from "vitest";
import {
  activityPaymentOrigin,
  PAYMENT_CONFIRMATION_LABELS,
  PAYMENT_ORIGIN_LABELS,
  paymentConfirmation,
  paymentOrigin,
} from "@/lib/agents/payment-origin";

describe("payment origin", () => {
  it("names the four origins with the requested texts", () => {
    expect(PAYMENT_ORIGIN_LABELS).toEqual({
      stripe_live: "Stripe — Pago real",
      stripe_test: "Stripe Sandbox — Pago de prueba",
      internal_simulation: "Simulación interna — Sin Stripe",
      manual: "Cobro manual real",
    });
  });

  it("tells a Stripe Sandbox payment (stored as simulated) from an internal simulation", () => {
    expect(paymentOrigin({ provider: "stripe", providerRef: "pi_1" })).toBe("stripe_live");
    expect(paymentOrigin({ provider: "simulated", providerRef: "stripe_test:pi_1" })).toBe("stripe_test");
    expect(paymentOrigin({ provider: "simulated", providerRef: "sim_1" })).toBe("internal_simulation");
    expect(paymentOrigin({ provider: "manual", providerRef: "manual:1" })).toBe("manual");
  });
});

describe("payment confirmation channel", () => {
  it("reads the channel of new Stripe rows and never invents it for historical ones", () => {
    expect(paymentConfirmation({ provider: "stripe", providerRef: "pi_1", confirmedBy: "stripe:webhook" })).toBe("webhook");
    expect(paymentConfirmation({ provider: "simulated", providerRef: "stripe_test:pi_1", confirmedBy: "stripe:sync" })).toBe("sync");
    expect(paymentConfirmation({ provider: "stripe", providerRef: "pi_1", confirmedBy: "stripe" })).toBe("unknown");
    expect(paymentConfirmation({ provider: "simulated", providerRef: "stripe_test:pi_1", confirmedBy: "" })).toBe("unknown");
  });

  it("credits Gabriel for manual payments and internal simulations, whatever the column holds", () => {
    expect(paymentConfirmation({ provider: "manual", providerRef: "manual:1", confirmedBy: "owner-user" })).toBe("owner");
    expect(paymentConfirmation({ provider: "simulated", providerRef: "sim_1", confirmedBy: "stripe:webhook" })).toBe("owner");
  });

  it("labels every channel", () => {
    expect(PAYMENT_CONFIRMATION_LABELS).toEqual({
      webhook: "Confirmado por el webhook de Stripe",
      sync: "Sincronizado mediante una consulta a Stripe",
      owner: "Registrado por Gabriel",
      unknown: "Origen de la confirmación no registrado",
    });
  });
});

describe("payment origin in the activity log", () => {
  it("derives the origin from the action and who wrote the row (historical rows included)", () => {
    expect(activityPaymentOrigin({ action: "payment.confirmed", actor: "system" })).toBe("stripe_live");
    expect(activityPaymentOrigin({ action: "payment.confirmed", actor: "owner" })).toBe("manual");
    expect(activityPaymentOrigin({ action: "payment.simulated", actor: "system" })).toBe("stripe_test");
    expect(activityPaymentOrigin({ action: "payment.simulated", actor: "owner" })).toBe("internal_simulation");
  });

  it("claims no origin for other actions or unexpected actors", () => {
    expect(activityPaymentOrigin({ action: "payment.refunded", actor: "system" })).toBeNull();
    expect(activityPaymentOrigin({ action: "order.created", actor: "agent" })).toBeNull();
    expect(activityPaymentOrigin({ action: "payment.confirmed", actor: "agent" })).toBeNull();
  });
});
