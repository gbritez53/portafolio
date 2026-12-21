// Compact activity feed (S7): one line per event with actor alias, client, human label and stored amount.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActivityFeed, ConfirmDelete, Disclosure } from "@/components/agents/compact";
import { OverviewView } from "@/components/agents/OverviewView";
import type { AgentActivity } from "@/types/agents";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const row = (overrides: Partial<AgentActivity>): AgentActivity => ({
  id: "r1", agentId: "a1", actor: "system", source: "server", action: "payment.simulated", entityType: "order", entityId: "o1",
  result: "Cobro de prueba con Stripe", summary: "ORD-1 · 15,00 €", evidenceText: "", evidenceUrl: "", createdAt: "2026-12-20T11:56:00.000Z", clientName: "Nova Market", ...overrides,
});

describe("Overview goal", () => {
  it("shows a separate goal ring above the metrics using only real collections", () => {
    const totals = { goalCents: 6000, collectedCents: 1500, pendingIncomeCents: 0, jobsInProgress: 0, jobsDelivered: 0,
      conversionRate: null, quotesSent: 0, salesClosed: 0, commissionsCents: 0, expensesCents: 0, marginCents: 1500 };
    const data = {
      totals, simulated: { payments: 2, collectedCents: 10400 }, pending: { approvals: 0, interventions: 0 }, recentActivity: [],
      agents: [{ id: "a1", displayName: "Dot", commercialName: "Vera", status: "active", metrics: totals }],
    };
    const markup = html(OverviewView, { environment: "preview", agentNames: { a1: "Vera" }, admin: { enabled: false, overview: { data, loading: false, error: "" } } });
    const goal = markup.match(/<section aria-labelledby="agents-goal-title".*?<\/section>/s)?.[0] ?? "";
    expect(text(goal)).toContain("Objetivo económico");
    expect(text(goal)).toContain("15,00 € de 60,00 €");
    expect(text(goal)).toContain("Faltan 45,00 €");
    expect(goal).toMatch(/role="progressbar"[^>]+aria-valuenow="25".*?<circle/s);
    expect(markup.indexOf(goal)).toBeLessThan(markup.indexOf('id="agents-key-title"'));
    expect(text(markup.replace(goal, ""))).toContain("104,00 €");
  });
});

describe("ActivityFeed", () => {
  it("renders one readable line per event, collapsed, without technical ids in the line", () => {
    const markup = html(ActivityFeed, { entries: [row({}), row({ id: "r2", actor: "owner", summary: "ORD-1 · 89,00 €" }), row({ id: "r3", actor: "agent", source: "agent", action: "payment_link.shared" })], agentNames: { a1: "Vera" } });
    const visible = text(markup);
    expect(visible).toContain("Stripe Sandbox · Nova Market · Cobro de prueba en Stripe Sandbox · 15,00 €");
    expect(visible).toContain("Gabriel · Nova Market · Cobro simulado (sin Stripe) · 89,00 €");
    expect(visible).toContain("Vera · Nova Market · Enlace de pago compartido con el cliente");
    expect(visible).not.toContain("payment_link.shared");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Verificado por el servidor"');
    expect(markup).toContain('aria-label="Registrado por Vera"');
  });

  it("keeps collapsible sections closed by default", () => {
    expect(html(Disclosure, { summary: "Ver más estadísticas", children: "x" })).not.toContain(" open");
  });
});

describe("ConfirmDelete", () => {
  it("starts as a single button with a stable id: the confirmation only appears after the first click", () => {
    const markup = html(ConfirmDelete, { id: "x-eliminar", label: "Eliminar oportunidad", question: "¿Seguro?", pending: false, onConfirm: () => {}, buttonClass: "btn" });
    expect(markup).toContain('id="x-eliminar"');
    expect(text(markup)).toContain("Eliminar oportunidad");
    expect(markup).not.toContain("x-eliminar-confirmar");
  });
});
