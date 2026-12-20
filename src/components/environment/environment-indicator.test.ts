// Indicator in /admin and /dot (S2, S3, S5, S8): rendered on the server with react-dom/server (no DOM env here).
// Each screen must carry real text plus data-testid/data-environment, and nothing unexpected may read as Production.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentIndicator } from "@/components/environment/EnvironmentIndicator";
import { evaluateEnvironment } from "@/lib/server/environment";
import { describeOperatingEnvironment } from "@/lib/server/agents/operating-environment";

const html = (type: unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(type as never, props as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const STATES = {
  preview: ["ENTORNO DE PRUEBAS", "Operaciones de prueba. No utilizar clientes reales."],
  development: ["DESARROLLO LOCAL", "Entorno local de desarrollo."],
  production: ["PRODUCCIÓN", "Entorno de operaciones reales."],
  unknown: ["ENTORNO NO VERIFICADO", "Operaciones comerciales restringidas por seguridad."],
} as const;

describe("EnvironmentIndicator", () => {
  it.each(Object.entries(STATES))("%s shows its texts as real DOM text with stable selectors", (name, [title, detail]) => {
    const markup = html(EnvironmentIndicator, { environment: name });
    expect(markup).toContain('data-testid="environment-indicator"');
    expect(markup).toContain(`data-environment="${name}"`);
    expect(text(markup)).toContain(`${title} ${detail}`);
    // The icon only repeats the text.
    expect(markup).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("never shows Production for a missing or unexpected value", () => {
    for (const value of [undefined, "", "prod", "PRODUCTION", { name: "production" }]) {
      const markup = html(EnvironmentIndicator, { environment: value });
      expect(markup).toContain('data-environment="unknown"');
      expect(markup).not.toContain("PRODUCCIÓN");
    }
  });
});

const fakeSession = { state: "anonymous", error: "", login: vi.fn(), redeem: vi.fn(), logout: vi.fn(), expire: vi.fn(), check: vi.fn() };

describe("/dot screens", { timeout: 30_000 }, () => {
  it("the access screen (login and invitation) shows the indicator", async () => {
    const { DotAccess } = await import("@/components/dot/DotAccess");
    const markup = html(DotAccess, { session: fakeSession, environment: "preview" });
    expect(markup).toContain('data-environment="preview"');
    expect(markup).toContain('id="dot-login-form"');
    expect(markup).toContain('id="dot-invitation-form"');
  });

  it("the session check and the workspace header show it", async () => {
    const { DotApp } = await import("@/components/dot/DotApp");
    expect(html(DotApp, { environment: "development" })).toContain('data-environment="development"');
    const { DotWorkspaceView } = await import("@/components/dot/DotWorkspaceView");
    const markup = html(DotWorkspaceView, { session: { ...fakeSession, state: "authenticated" }, environment: "preview" });
    // The header is sticky above every section (Misión, Oportunidades, Presupuestos, Pedidos y enlaces, Actividad).
    expect(markup.indexOf('data-testid="environment-indicator"')).toBeLessThan(markup.indexOf('id="dot-navegacion"'));
  });

  it("Mission shows the server rules, not editable, with the configured values", async () => {
    const { EnvironmentRules } = await import("@/components/dot/EnvironmentRules");
    const environment = describeOperatingEnvironment(
      evaluateEnvironment("production", true), { state: "live_configured", mode: "live" }, { goalCents: 9000, approvalThresholdCents: 15000 },
    );
    const markup = html(EnvironmentRules, { environment });
    expect(markup).toContain('id="dot-entorno-reglas"');
    expect(markup).toContain('data-environment="production"');
    expect(text(markup)).toContain("Entorno y reglas de operación");
    expect(text(markup).replace(/\s/g, " ")).toContain("(actualmente 150,00 €)");
    expect(text(markup)).toContain("Stripe: Configurado en producción. Enlaces de pago disponibles en este entorno: sí.");
    expect(markup).not.toMatch(/<(input|textarea|button|form)\b/);
  });
});

// The first import of the panel pulls every section module, which is slow under a full parallel run.
describe("/admin screens", { timeout: 30_000 }, () => {
  it("the panel login shows the indicator", async () => {
    const { Dashboard } = await import("@/components/Dashboard");
    expect(html(Dashboard, { environment: "preview" })).toContain('data-environment="preview"');
  });

  it("the unlocked panel header shows it above the section switcher, so every section has it", async () => {
    const { UnlockedDashboard } = await import("@/components/Dashboard");
    const markup = html(UnlockedDashboard, { onLock: vi.fn(), environment: "unknown" });
    const indicator = markup.indexOf('data-testid="environment-indicator"');
    expect(indicator).toBeGreaterThan(-1);
    expect(markup).toContain('data-environment="unknown"');
    for (const section of ["Clientes", "Contraseñas", "Gastos", "Súper", "Autónomo", "Agentes"]) {
      expect(text(markup), section).toContain(section);
      expect(indicator, section).toBeLessThan(markup.indexOf(section));
    }
  });
});
