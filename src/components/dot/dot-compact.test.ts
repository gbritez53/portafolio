// Compact /dot workspace (S9): rendered with react-dom/server (no DOM env here). Ids stay stable for browser agents and
// collapsed content stays in the DOM inside native <details>.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActivitySection } from "@/components/dot/ActivitySection";
import { MissionSection } from "@/components/dot/MissionSection";
import { PrioritiesStrip } from "@/components/dot/PrioritiesStrip";
import { QuotesSection } from "@/components/dot/QuotesSection";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import type { DotMe } from "@/lib/dot-api";
import { describeOperatingEnvironment } from "@/lib/server/agents/operating-environment";
import { evaluateEnvironment } from "@/lib/server/environment";
import { AGENT_PERMISSIONS, type AgentActivity, type AgentIntervention, type Opportunity, type Order, type Quote } from "@/types/agents";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

const workspace = { data: null, loading: false, loadError: "", loadedAt: null, notice: null, reload: vi.fn(), run: vi.fn(), updateOrder: vi.fn(), dismiss: vi.fn() } as unknown as DotWorkspace;

const quote = (overrides: Partial<Quote>): Quote => ({
  id: "q1", agentId: "a1", opportunityId: "op1", number: "PRE-0001", clientName: "Nova Market", subtotalCents: 8900, totalCents: 8900,
  status: "draft", revision: 2, approvalRequired: false, approvalState: "not_required", lastDecision: null, clientResponse: "",
  acceptanceEvidence: "", acceptanceEvidenceUrl: "", sentAt: null, acceptedAt: null, createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z", version: 1, items: [{ description: "Landing page", quantity: 1, unitCents: 8900 }], discountCents: 0,
  scope: "Diseño de una landing page con formulario de contacto.", deliveryDays: 7, revisionsIncluded: 2, ...overrides,
});

describe("Prioridades strip", () => {
  it("shows each pending count with an anchor to the work", () => {
    const markup = html(PrioritiesStrip, {
      quotes: [quote({ id: "q1", status: "pending_approval" }), quote({ id: "q2", status: "approved" }), quote({ id: "q3", status: "changes_requested" })],
      orders: [{ id: "o1", workStatus: "in_progress" } as Order, { id: "o2", workStatus: "delivered" } as Order],
      interventions: [{ id: "i1", status: "open" } as AgentIntervention],
    });
    expect(markup).toContain('id="dot-prioridades"');
    expect(markup).toContain('href="#aprobaciones"');
    expect(markup).toContain('href="#presupuesto-q2"');
    expect(markup).toContain('href="#presupuesto-q3"');
    expect(markup).toContain('href="#pedidos"');
    expect(markup).toContain('href="#intervenciones-lista"');
    const words = text(markup);
    expect(words).toContain("1 Aprobaciones pendientes");
    expect(words).toContain("1 Pedidos activos");
    expect(words).not.toContain("Sin tareas pendientes");
  });

  it("says «Sin tareas pendientes» when every count is zero", () => {
    const markup = html(PrioritiesStrip, { quotes: [quote({ status: "sent" })], orders: [], interventions: [] });
    expect(text(markup)).toContain("Sin tareas pendientes");
    expect(markup).not.toContain('href="#');
  });
});

describe("Actividad in compact rows", () => {
  const entry = (overrides: Partial<AgentActivity>): AgentActivity => ({
    id: "e1", agentId: "a1", actor: "system", source: "server", action: "payment.simulated", entityType: "order", entityId: "o1", result: "",
    summary: "ORD-1 · 15,00 €", evidenceText: "", evidenceUrl: "", createdAt: "2026-12-20T12:27:00.000Z", clientName: "Nova Market", ...overrides,
  });
  const activity = [
    entry({ id: "sandbox" }),
    entry({ id: "internal", actor: "owner", summary: "ORD-1 · 89,00 €" }),
    entry({ id: "declared", actor: "agent", source: "agent", action: "quote.sent", entityType: "quote", summary: "PRE-0001", evidenceUrl: "javascript:alert(1)" }),
  ];

  it("tells a Stripe Sandbox payment from an internal simulation on the row line", () => {
    const words = text(html(ActivitySection, { activity, agentName: "Vera" }));
    expect(words).toContain("13:27 · Stripe Sandbox · Nova Market · Cobro de prueba en Stripe Sandbox · 15,00 €");
    expect(words).toContain("13:27 · Gabriel · Nova Market · Cobro simulado (sin Stripe) · 89,00 €");
  });

  it("keeps the list id, one stable id per row as a native <details>, and declared vs verified on every row", () => {
    const markup = html(ActivitySection, { activity, agentName: "Vera" });
    expect(markup).toContain('id="actividad-tabla"');
    for (const id of ["sandbox", "internal", "declared"]) expect(markup).toMatch(new RegExp(`<details[^>]*id="actividad-${id}"`));
    const words = text(markup);
    expect(words.match(/Verificado por el servidor/g)?.length).toBeGreaterThanOrEqual(2);
    expect(words).toContain("Registrado por Vera");
    expect(markup).not.toContain('href="javascript:');
  });
});

describe("Misión", () => {
  const me = {
    agent: { id: "a1", handle: "dot", displayName: "Dot", commercialName: "Vera", label: "Vera", status: "active" },
    mission: { goalCents: 50000, approvalThresholdCents: 10000, currency: "EUR", timezone: "Europe/Madrid" },
    instructions: [{ id: "in1", agentId: "a1", body: "Prioriza Nova Market.", active: true, createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z", version: 1 }],
    metrics: {
      goalCents: 50000, collectedCents: 8900, progressPercent: 18, taxBaseCents: null, vatCents: null, commissionsCents: 0, expensesCents: 0, marginCents: 0,
      pendingIncomeCents: 1500, quotesSent: 3, salesClosed: 1, jobsInProgress: 2, jobsDelivered: 1, conversionRate: 0.33, simulated: { collectedCents: 1500, payments: 1 },
    },
    pending: { approvals: 1, interventions: 0 },
    permissions: AGENT_PERMISSIONS,
    environment: describeOperatingEnvironment(evaluateEnvironment("preview", true), { state: "test_configured", mode: "test" }, { goalCents: 50000, approvalThresholdCents: 10000 }),
  } as unknown as DotMe;

  it("keeps the rules, the limits and the approval limit visible, and folds permissions and secondary stats", () => {
    const markup = html(MissionSection, { me });
    expect(markup).toContain('id="dot-entorno-reglas"');
    expect(markup).toContain('id="dot-limite-aprobacion"');
    expect(markup).toContain('id="dot-aviso-limites"');
    expect(markup).toContain('id="dot-pendientes"');
    expect(markup).toContain('id="instruccion-in1"');
    const words = text(markup);
    expect(words).toContain("Esta web no envía correos, no contacta con clientes, no cobra pagos ni ejecuta trabajos.");
    expect(words).toContain("Los cobros solo los confirma Gabriel o el servidor; tú no puedes confirmarlos.");
    expect(markup).toMatch(/<details id="dot-permisos"(?![^>]*\sopen)[^>]*>\s*<summary[^>]*>[^<]*(<[^>]+>[^<]*)*Mis permisos/);
    expect(markup).toMatch(/<details id="dot-mas-estadisticas"(?![^>]*\sopen)/);
    expect(markup).toContain('id="dot-presupuestos-enviados"');
    expect(markup).toContain('id="dot-permisos-permitidos"');
    expect(markup).toContain('id="permisos-titulo"');
    // Test money stays apart and labelled, never added to the real figure.
    expect(markup).toContain('id="dot-simulado"');
    expect(markup.match(/id="dot-cobrado"[^>]*>([^<]*)</)?.[1]).toContain("89,00");
  });
});

describe("Presupuestos", () => {
  const panel = (name: string, current = quote({}), quoteSends: unknown[] = []) => text(html(QuotesSection, {
    workspace: { ...workspace, data: { me: { environment: { name, verified: name !== "unknown", isProduction: name === "production" } }, quoteSends } },
    quotes: [current], opportunities: [], thresholdCents: 10000,
  }));
  it("only offers simulated e-mail for eligible quotes in verified test environments", () => {
    expect(panel("preview")).toContain("Simular envío con PDF");
    expect(panel("preview", quote({ deliveryDays: 1, revisionsIncluded: 1 }))).toContain("Plazo 1 día · 1 revisión");
    expect(panel("development")).toContain("Preparado para enviar");
    expect(panel("production")).not.toContain("Simular envío con PDF");
    expect(panel("unknown")).not.toContain("Simular envío con PDF");
    expect(panel("preview", quote({ approvalRequired: true, approvalState: "required" }))).not.toContain("Simular envío con PDF");
  });

  it("distinguishes manual, simulated and provider records for this quote and revision only", () => {
    const accepted = quote({ status: "accepted" });
    const record = { quoteId: accepted.id, revision: 2, status: "simulated" };
    expect(panel("preview", accepted, [record])).toContain("Envío simulado");
    expect(panel("production", accepted, [{ ...record, status: "sent" }])).toContain("Enviado mediante proveedor");
    expect(panel("preview", accepted, [{ ...record, quoteId: "q2" }, { ...record, revision: 1 }])).toContain("Registrado manualmente");
  });

  it("links the PDF of the exact revision to view and to download", () => {
    const markup = html(QuotesSection, {
      workspace, quotes: [quote({ status: "pending_approval" })],
      opportunities: [{ id: "op1", clientAlias: "Nova Market", status: "negotiating" } as Opportunity], thresholdCents: 10000,
    });
    expect(markup).toContain('href="/api/agent/quote-pdf?id=q1&amp;revision=2"');
    expect(markup).toContain('href="/api/agent/quote-pdf?id=q1&amp;revision=2&amp;download=1"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(text(markup)).toContain("Ver PDF");
    expect(text(markup)).toContain("Descargar");
    // Long content moves into a closed native <details>, still in the DOM with its ids.
    expect(markup).toMatch(/<details id="presupuesto-q1-detalles"(?![^>]*\sopen)/);
    expect(markup).toContain('id="presupuesto-q1-lineas"');
    expect(markup).toContain('id="presupuesto-q1-total"');
  });
});
