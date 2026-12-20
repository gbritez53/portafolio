// Engagements and commercial preferences in /admin (S12): rendered with react-dom/server (no DOM env here).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExtensionLinkControl, OpportunityRow } from "@/components/agents/OpportunitiesView";
import { CommercialPrefsForm } from "@/components/agents/SettingsView";
import { autonomyExplanation } from "@/lib/agents/engagements";
import type { AgentSettings, Opportunity } from "@/types/agents";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const admin = { enabled: false, revision: 0, handleError: vi.fn(), run: vi.fn(), refresh: vi.fn() };

const opportunity = (overrides: Partial<Opportunity>): Opportunity => ({
  id: "op-root", agentId: "a1", clientAlias: "Nova Market", origin: "found", channel: "LinkedIn", url: "", service: "Landing page", description: "",
  estimatedCents: 8900, difficulty: "medium", priority: "medium", status: "converted", notes: "", nextFollowUp: null, parentOpportunityId: null,
  detectedAt: "2026-12-20T10:00:00.000Z", createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z", version: 1, ...overrides,
}) as Opportunity;

const root = opportunity({});
const extension = opportunity({ id: "op-ext", service: "Formulario extra", estimatedCents: 1500, status: "negotiating", parentOpportunityId: "op-root", version: 3 });
const otherRoot = opportunity({ id: "op-other", clientAlias: "Atlas Café", service: "Logo", status: "contacted" });
const otherAgent = opportunity({ id: "op-foreign", agentId: "a2", clientAlias: "Ajeno", service: "Web" });
const all = [root, extension, otherRoot, otherAgent];

describe("extension badge in the opportunities list", () => {
  it("names the root order of an extension", () => {
    const markup = text(html(OpportunityRow, { item: extension, opportunities: all, admin, agentNames: {}, showToast: vi.fn() }));
    expect(markup).toContain("Ampliación de Nova Market · Landing page");
  });

  it("shows no badge on an independent order", () => {
    const markup = text(html(OpportunityRow, { item: otherRoot, opportunities: all, admin, agentNames: {}, showToast: vi.fn() }));
    expect(markup).not.toContain("Ampliación de");
  });
});

describe("link control in the opportunity details", () => {
  it("offers only root orders of the same agent, with the current link selected and the rule explained", () => {
    const markup = html(ExtensionLinkControl, { item: extension, opportunities: all, admin, showToast: vi.fn() });
    const words = text(markup);
    expect(words).toContain("Las ampliaciones suman con su encargo para el límite de aprobación.");
    expect(words).toContain("Encargo independiente");
    expect(markup).toMatch(/<option value="op-root" selected="">Nova Market · Landing page<\/option>/);
    expect(markup).toContain('value="op-other"');
    expect(markup).not.toContain('value="op-foreign"');
    expect(markup).not.toContain('value="op-ext"');
    expect(words).toContain("Quitar vínculo");
  });

  it("does not offer linking a root that already has extensions", () => {
    const markup = html(ExtensionLinkControl, { item: root, opportunities: all, admin, showToast: vi.fn() });
    expect(text(markup)).toContain("Tiene 1 ampliación");
    expect(markup).not.toContain("<select");
  });
});

describe("commercial preferences form", () => {
  const settings: AgentSettings = {
    agentId: "a1", goalCents: 50000, approvalThresholdCents: 10000, currency: "EUR", timezone: "Europe/Madrid", vatRateBps: null,
    commercialPrefs: { launchStrategy: "Precios de lanzamiento para conseguir reseñas.", pricingGuidelines: "Landing desde 60 €.", preferSmallQuickJobs: true, freePricingNoMinimum: false },
    version: 4, updatedAt: "2026-12-20T10:00:00.000Z",
  };

  it("renders every preference with its value and the read-only goal, limit and autonomy rule", () => {
    const markup = html(CommercialPrefsForm, { settings, admin, showToast: vi.fn(), onConflict: vi.fn() });
    const words = text(markup);
    for (const label of ["Estrategia comercial de lanzamiento", "Orientaciones de precios", "Prefiere trabajos pequeños y rápidos", "Libertad para fijar precios sin mínimo obligatorio"]) {
      expect(words).toContain(label);
    }
    expect(markup).toMatch(/<textarea[^>]*>Precios de lanzamiento para conseguir reseñas\.<\/textarea>/);
    expect(markup).toMatch(/<textarea[^>]*>Landing desde 60 €\.<\/textarea>/);
    expect(markup).toMatch(/<input[^>]*id="commercial-small-a1"[^>]*checked=""/);
    expect(markup).not.toMatch(/<input[^>]*id="commercial-free-a1"[^>]*checked=""/);
    expect(words).toContain("500,00");
    expect(words).toContain("100,00");
    expect(words).toContain(text(autonomyExplanation(10000)));
    expect(words).toContain("Guardar preferencias");
  });
});
