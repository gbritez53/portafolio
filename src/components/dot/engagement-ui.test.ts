// Engagements and commercial preferences in /dot (S12): rendered with react-dom/server (no DOM env here). Collapsed
// content stays in the DOM inside native <details>.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MissionSection } from "@/components/dot/MissionSection";
import { OpportunitiesSection } from "@/components/dot/OpportunitiesSection";
import { QuoteEditor } from "@/components/dot/QuoteEditor";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import type { DotMe } from "@/lib/dot-api";
import { autonomyExplanation } from "@/lib/agents/engagements";
import { describeOperatingEnvironment } from "@/lib/server/agents/operating-environment";
import { evaluateEnvironment } from "@/lib/server/environment";
import { AGENT_PERMISSIONS, type Opportunity, type Quote } from "@/types/agents";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const workspace = { data: null, loading: false, loadError: "", loadedAt: null, notice: null, reload: vi.fn(), run: vi.fn(), updateOrder: vi.fn(), dismiss: vi.fn() } as unknown as DotWorkspace;

const opportunity = (overrides: Partial<Opportunity>): Opportunity => ({
  id: "op-root", agentId: "a1", clientAlias: "Nova Market", origin: "found", channel: "LinkedIn", url: "", service: "Landing page", description: "",
  estimatedCents: 8900, difficulty: "medium", priority: "medium", status: "converted", notes: "", nextFollowUp: null, parentOpportunityId: null,
  detectedAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z", version: 1, ...overrides,
}) as Opportunity;
const root = opportunity({});
const extension = opportunity({ id: "op-ext", service: "Formulario extra", estimatedCents: 1500, status: "negotiating", parentOpportunityId: "op-root" });

const me = (mission: Partial<DotMe["mission"]>) => ({
  agent: { id: "a1", handle: "dot", displayName: "Dot", commercialName: "Vera", label: "Vera", status: "active" },
  mission: { goalCents: 50000, approvalThresholdCents: 10000, currency: "EUR", timezone: "Europe/Madrid", ...mission },
  instructions: [],
  metrics: {
    goalCents: 50000, collectedCents: 8900, progressPercent: 18, taxBaseCents: null, vatCents: null, commissionsCents: 0, expensesCents: 0, marginCents: 0,
    pendingIncomeCents: 1500, quotesSent: 3, salesClosed: 1, jobsInProgress: 2, jobsDelivered: 1, conversionRate: 0.33, simulated: { collectedCents: 0, payments: 0 },
  },
  pending: { approvals: 0, interventions: 0 },
  permissions: AGENT_PERMISSIONS,
  environment: describeOperatingEnvironment(evaluateEnvironment("preview", true), { state: "test_configured", mode: "test" }, { goalCents: 50000, approvalThresholdCents: 10000 }),
}) as unknown as DotMe;

describe("mission: autonomy and commercial preferences", () => {
  it("shows the autonomy rule next to the approval limit and Gabriel's preferences in a native <details>", () => {
    const autonomy = autonomyExplanation(10000);
    const markup = html(MissionSection, {
      me: me({
        autonomy,
        commercial: { launchStrategy: "Precios de lanzamiento para conseguir reseñas.", pricingGuidelines: "Landing desde 60 €.", preferSmallQuickJobs: true, freePricingNoMinimum: false },
      }),
    });
    expect(markup).toContain('id="dot-limite-aprobacion"');
    expect(markup).toContain('id="dot-autonomia"');
    expect(markup).toMatch(/<details id="dot-preferencias-comerciales"/);
    const words = text(markup);
    expect(words).toContain(text(autonomy));
    expect(words).toContain("Preferencias comerciales de Gabriel");
    expect(words).toContain("Precios de lanzamiento para conseguir reseñas.");
    expect(words).toContain("Landing desde 60 €.");
    expect(words).toContain("Prefiere trabajos pequeños y rápidos: Sí");
    expect(words).toContain("Libertad para fijar precios sin mínimo obligatorio: No");
  });

  it("still renders when the server sent no preferences or autonomy text", () => {
    const markup = html(MissionSection, { me: me({}) });
    expect(markup).toContain('id="dot-preferencias-comerciales"');
    expect(text(markup)).toContain(text(autonomyExplanation(10000)));
    expect(text(markup)).toContain("Gabriel todavía no ha indicado preferencias comerciales.");
  });
});

describe("opportunities: extensions", () => {
  it("offers root orders only as «Es ampliación de» and badges the extension rows", () => {
    const markup = html(OpportunitiesSection, { workspace, opportunities: [root, extension] });
    expect(markup).toContain('id="oportunidad-nueva-ampliacion"');
    const createSelect = markup.match(/<select id="oportunidad-nueva-ampliacion"[\s\S]*?<\/select>/)?.[0] ?? "";
    expect(createSelect).toContain('value="op-root"');
    expect(createSelect).not.toContain('value="op-ext"');
    expect(text(createSelect)).toContain("No, es un encargo independiente");
    expect(text(markup)).toContain("Ampliación de Nova Market · Landing page");
    // The root row itself carries no extension badge.
    const rootRow = markup.match(/<article id="oportunidad-op-root"[\s\S]*?<\/article>/)?.[0] ?? "";
    expect(text(rootRow)).not.toContain("Ampliación de");
  });
});

describe("opportunities: delete", () => {
  it("offers «Eliminar oportunidad» only without quotes or extensions; the others explain why", () => {
    const openRoot = { ...root, status: "negotiating" as const };
    const loose = opportunity({ id: "op-loose", clientAlias: "Luz Norte", service: "Logo", status: "detected" });
    const converted = opportunity({ id: "op-done", status: "converted" });
    const markup = html(OpportunitiesSection, { workspace, opportunities: [openRoot, extension, loose, converted], quotes: [{ opportunityId: "op-ext" } as Quote] });
    const article = (id: string) => text(markup.match(new RegExp(`<article id="oportunidad-${id}"[\\s\\S]*?</article>`))?.[0] ?? "");
    expect(markup).toContain('id="oportunidad-op-loose-eliminar"');
    expect(article("op-loose")).toContain("Eliminar oportunidad");
    expect(article("op-root")).toContain("Tiene ampliaciones: no se puede eliminar, márcala como «Descartada».");
    expect(article("op-ext")).toContain("Tiene presupuestos: no se puede eliminar, márcala como «Descartada».");
    expect(article("op-done")).not.toContain("Eliminar");
    expect(markup).not.toContain('id="oportunidad-op-root-eliminar"');
  });
});

describe("quote editor: approval preview per engagement", () => {
  const quote = (overrides: Partial<Quote>): Quote => ({
    id: "q-root", agentId: "a1", opportunityId: "op-root", number: "PRE-0001", clientName: "Nova Market", subtotalCents: 8900, totalCents: 8900,
    status: "sent", revision: 1, approvalRequired: false, approvalState: "not_required", lastDecision: null, clientResponse: "",
    acceptanceEvidence: "", acceptanceEvidenceUrl: "", sentAt: null, acceptedAt: null, createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z", version: 1, items: [{ description: "Landing page", quantity: 1, unitCents: 8900 }], discountCents: 0,
    scope: "Landing page.", deliveryDays: 7, revisionsIncluded: 2, ...overrides,
  });
  const extensionQuote = quote({ id: "q-ext", opportunityId: "op-ext", number: "PRE-0002", totalCents: 1500, subtotalCents: 1500, status: "draft", items: [{ description: "Formulario", quantity: 1, unitCents: 1500 }] });
  const quotes = [quote({}), extensionQuote];

  it("adds the root order's live quotes to the extension (89 € + 15 € = 104 €)", () => {
    const words = text(html(QuoteEditor, { workspace, opportunities: [root, extension], quotes, thresholdCents: 10000, quote: extensionQuote }));
    expect(words).toContain("Total acumulado del encargo (con sus ampliaciones): 104,00");
    expect(words).toContain("Necesitará la aprobación de Gabriel");
  });

  it("counts the opportunity alone when it is an independent order", () => {
    const independent = { ...extension, parentOpportunityId: null };
    const words = text(html(QuoteEditor, { workspace, opportunities: [root, independent], quotes, thresholdCents: 10000, quote: extensionQuote }));
    expect(words).toContain("Total acumulado del encargo (con sus ampliaciones): 15,00");
    expect(words).not.toContain("Necesitará la aprobación de Gabriel");
  });
});
