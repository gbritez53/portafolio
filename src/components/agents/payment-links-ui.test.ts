// Stripe links and payment origins in /admin (S1-S4): rendered with react-dom/server (no DOM env here).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CheckoutList, INTERNAL_SIMULATION_EXPLANATION, PaymentsList, SimulateDialog } from "@/components/agents/OrdersView";
import { copyPaymentLink, PaymentLinkActions } from "@/components/agents/payments-ui";
import { ActivityTimeline } from "@/components/agents/ui";
import { ActivitySection } from "@/components/dot/ActivitySection";
import { PAYMENT_LINK_STATE_LABELS, type AgentActivity, type AgentPayment, type OwnerCheckout, type OwnerOrder, type PaymentLinkState } from "@/types/agents";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const URL_TEST = "https://checkout.stripe.com/c/pay/cs_test_a1";

const checkout = (state: PaymentLinkState, extra: Partial<OwnerCheckout> = {}): OwnerCheckout => ({
  id: `c-${state}`, status: "open", state, livemode: false, amountCents: 4000, url: URL_TEST, expiresAt: null, sharedAt: null, completedAt: null,
  createdAt: "2026-12-19T10:00:00.000Z", refundedCents: 0, stripeSessionId: `cs_test_${state}`, paymentIntentId: null, paymentId: null,
  feeCents: null, netCents: null, reviewReason: "", ...extra,
});
const order = (checkouts: OwnerCheckout[], extra: Partial<OwnerOrder> = {}) =>
  ({ id: "o1", code: "P-0001", clientName: "Cliente ficticio", workStatus: "pending", paymentStatus: "unpaid", amountCents: 4000, sandbox: true, checkouts, payments: [], history: [], ...extra }) as unknown as OwnerOrder;
const list = (orderValue: OwnerOrder) => html(CheckoutList, { order: orderValue, onToast: () => undefined });

describe("open and copy a payable Stripe link (S1)", () => {
  it("opens it in a new tab without opener or referrer, and labels a test link as a test operation", () => {
    const markup = list(order([checkout("awaiting_payment")]));
    expect(markup).toContain('data-testid="payment-link-actions"');
    expect(markup).toContain(`href="${URL_TEST}"`);
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toMatch(/referrerPolicy="no-referrer"/i);
    expect(text(markup)).toContain("Abrir enlace de pago de prueba");
    expect(text(markup)).toContain("Copiar enlace de pago de prueba");
    expect(text(markup)).toContain("Stripe Sandbox: operación de prueba, sin cobro real.");
  });

  it("names a live link plainly, without the test note", () => {
    const markup = list(order([checkout("generated", { livemode: true })], { sandbox: false }));
    expect(text(markup)).toContain("Abrir enlace de pago");
    expect(text(markup)).not.toContain("de prueba");
    expect(text(markup)).not.toContain("Stripe Sandbox");
  });

  it.each(["paid", "expired", "canceled", "failed", "refunded"] as PaymentLinkState[])("keeps a %s link as history only, with no way to pay it", (state) => {
    const markup = list(order([checkout(state, { url: null })], { paymentStatus: state === "paid" || state === "refunded" ? "paid" : "unpaid" }));
    expect(markup).not.toContain("payment-link-actions");
    expect(markup).not.toContain("checkout.stripe.com");
    expect(text(markup)).toContain("Enlace cerrado: se conserva como historial y no puede iniciar otro pago.");
    expect(text(markup)).toContain(`cs_test_${state}`);
  });

  it("offers nothing for an unsafe URL, a paid order or a cancelled one", () => {
    expect(list(order([checkout("awaiting_payment", { url: "https://evil.example/pay" })]))).not.toContain("payment-link-actions");
    expect(list(order([checkout("awaiting_payment")], { paymentStatus: "paid" }))).not.toContain("payment-link-actions");
    expect(list(order([checkout("awaiting_payment")], { workStatus: "cancelled" }))).not.toContain("payment-link-actions");
  });

  it("copies only a valid Stripe URL, locally: no request to any server", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const write = vi.fn(async () => undefined);
    expect(await copyPaymentLink(URL_TEST, write)).toBe(true);
    expect(write).toHaveBeenCalledWith(URL_TEST);
    expect(await copyPaymentLink("https://evil.example/pay", write)).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("renders the copy button with a status region for its temporary confirmation", () => {
    const markup = html(PaymentLinkActions, { url: URL_TEST, livemode: true, onToast: () => undefined });
    expect(markup).toContain('role="status"');
    expect(text(markup)).toContain("Copiar enlace de pago");
  });
});

describe("link states (S2)", () => {
  it("shows every state with its label, «Enlace cancelado» included", () => {
    const states: PaymentLinkState[] = ["generated", "awaiting_payment", "processing", "paid", "failed", "expired", "canceled", "partially_refunded", "refunded", "needs_review"];
    const markup = text(list(order(states.map((state) => checkout(state, { url: null })))));
    for (const state of states) expect(markup).toContain(PAYMENT_LINK_STATE_LABELS[state]);
    expect(PAYMENT_LINK_STATE_LABELS).toMatchObject({
      generated: "Enlace generado", awaiting_payment: "Esperando pago", processing: "Pago en procesamiento", paid: "Pago confirmado",
      failed: "Pago fallido", expired: "Enlace caducado", canceled: "Enlace cancelado", partially_refunded: "Reembolso parcial",
      refunded: "Reembolso completo",
    });
    expect(PAYMENT_LINK_STATE_LABELS.needs_review).toContain("Requiere revisión");
  });
});

describe("internal simulation (S3)", () => {
  const dialog = (orderValue: OwnerOrder) => text(html(SimulateDialog, { order: orderValue, onClose: () => undefined, onSubmit: async () => "" }));

  it("says what it is, with the requested explanation", () => {
    expect(INTERNAL_SIMULATION_EXPLANATION).toBe(
      "Esta acción registra un cobro ficticio directamente en el sistema. No procesa una tarjeta ni comprueba la integración con Stripe. Si existe un enlace de pago activo, se cancelará.",
    );
    const markup = dialog(order([]));
    expect(markup).toContain("Simular cobro interno (sin Stripe)");
    expect(markup).toContain(INTERNAL_SIMULATION_EXPLANATION);
    expect(markup).not.toContain("solo pruebas locales");
    expect(markup).not.toContain("enlace de pago de Stripe activo");
  });

  it("warns explicitly before canceling an active link", () => {
    const markup = dialog(order([checkout("awaiting_payment")]));
    expect(markup).toContain("Este pedido tiene un enlace de pago de Stripe activo. Si continúas, el enlace se cancelará y el cliente ya no podrá pagar con él.");
    expect(markup).toContain("Cancelar el enlace y simular el cobro");
  });
});

describe("payment origin (S4)", () => {
  const payment = (extra: Partial<AgentPayment>): AgentPayment => ({
    id: Math.random().toString(36), orderId: "o1", agentId: "a1", provider: "manual", providerRef: "manual:1", kind: "payment", amountCents: 4000,
    commissionCents: 0, status: "confirmed", simulated: false, note: "", confirmedAt: "2026-12-19T10:00:00.000Z", createdAt: "2026-12-19T10:00:00.000Z",
    confirmation: "owner", ...extra,
  });

  it("labels each payment with its origin and how it was confirmed, without inventing history", () => {
    const markup = text(html(PaymentsList, {
      payments: [
        payment({ provider: "stripe", providerRef: "pi_1", confirmation: "webhook" }),
        payment({ provider: "simulated", providerRef: "stripe_test:pi_2", simulated: true, confirmation: "sync" }),
        payment({ provider: "simulated", providerRef: "sim_3", simulated: true }),
        payment({ provider: "stripe", providerRef: "pi_4", confirmation: "unknown" }),
        payment({}),
      ],
    }));
    for (const label of ["Stripe — Pago real", "Stripe Sandbox — Pago de prueba", "Simulación interna — Sin Stripe", "Cobro manual real"]) expect(markup).toContain(label);
    for (const label of ["Confirmado por el webhook de Stripe", "Sincronizado mediante una consulta a Stripe", "Origen de la confirmación no registrado", "Registrado por Gabriel"]) {
      expect(markup).toContain(label);
    }
  });

  const entry = (action: string, actor: AgentActivity["actor"]): AgentActivity => ({
    id: `${action}-${actor}`, agentId: "a1", actor, source: "server", action, entityType: "order", entityId: "o1", result: "",
    summary: "P-0001 · 40,00 €", evidenceText: "", evidenceUrl: "", createdAt: "2026-12-19T10:00:00.000Z",
  });
  const entries = [entry("payment.simulated", "system"), entry("payment.simulated", "owner"), entry("payment.confirmed", "system"), entry("payment.confirmed", "owner")];

  it("shows the origin in the owner activity log", () => {
    const markup = text(html(ActivityTimeline, { entries, agentNames: {} }));
    expect(markup).toContain("Cobro de prueba · Stripe Sandbox — Pago de prueba");
    expect(markup).toContain("Cobro de prueba · Simulación interna — Sin Stripe");
    expect(markup).toContain("Cobro confirmado · Stripe — Pago real");
    expect(markup).toContain("Cobro confirmado · Cobro manual real");
  });

  it("shows the same origin in Vera's activity log, without «solo pruebas locales»", () => {
    const markup = text(html(ActivitySection, { activity: entries, agentName: "Vera" }));
    expect(markup).toContain("Cobro de prueba · Stripe Sandbox — Pago de prueba");
    expect(markup).toContain("Cobro de prueba · Simulación interna — Sin Stripe");
    expect(markup).not.toContain("solo pruebas locales");
  });
});
