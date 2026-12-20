// Environment seen by Vera (S4, S6, S9): /api/agent/me reports it from the server, the client cannot change it,
// and an unverified environment stops the agent's commercial writes without touching data. Fictitious data only.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { call, fakeCookies, runMiddleware } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso } = await import("@/lib/turso");
const auth = await import("@/lib/server/agents/auth");
const session = await import("@/pages/api/agent/session");
const invitation = await import("@/pages/api/agent/invitation");
const me = await import("@/pages/api/agent/me");
const paymentLinks = await import("@/pages/api/agent/payment-links");
const { isSimulationAllowed } = await import("@/lib/server/agents/payments/simulated");

const PASSPHRASE = "frase-de-acceso-de-vera-pruebas-2026";
let agentId = "";
let token = "";

function runAs(vercelEnv: string, prod: boolean) {
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("PROD", prod);
}

beforeAll(async () => {
  agentId = await auth.ensureAgent("vera", "Vera");
  const issued = await auth.createInvitation(agentId);
  expect((await call(invitation.POST, { method: "POST", body: { code: issued!.code, passphrase: PASSPHRASE }, ip: "198.51.100.30" })).status).toBe(200);
  const cookies = fakeCookies();
  expect((await call(session.POST, { method: "POST", body: { handle: "vera", passphrase: PASSPHRASE }, cookies, ip: "198.51.100.31" })).status).toBe(200);
  token = cookies.jar.get(auth.AGENT_COOKIE)!;
});

afterEach(() => runAs("", false));

const getMe = (headers: Record<string, string> = {}, url?: string) => call(me.GET, { agentId, headers, url });

describe("GET /api/agent/me environment", () => {
  it("keeps the previous fields and adds the server environment (Preview)", async () => {
    runAs("preview", true);
    const response = await getMe();
    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(expect.arrayContaining(["agent", "mission", "instructions", "metrics", "pending", "permissions", "environment"]));
    expect(response.body.environment).toMatchObject({
      name: "preview", label: "Entorno de pruebas", isSandbox: true, allowRealPayments: false, allowTestOperations: true,
      stripe: { state: "not_configured", mode: null, paymentLinksAvailable: false },
      rules: { title: "Entorno y reglas de operación" },
    });
  });

  it("uses the configured mission values in the Production rules", async () => {
    await (await getTurso()).execute({ sql: "UPDATE agent_settings SET approval_threshold_cents = 25000 WHERE agent_id = ?", args: [agentId] });
    runAs("production", true);
    const environment = (await getMe()).body.environment;
    expect(environment).toMatchObject({ name: "production", isProduction: true, allowRealPayments: false, stripe: { state: "not_configured", paymentLinksAvailable: false } });
    expect(environment.rules.items.join(" ").replace(/\s/g, " ")).toContain("(actualmente 250,00 €)");
  });

  it("never exposes secrets or connection details", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_secret_value_never_shown");
    runAs("preview", true);
    const text = JSON.stringify((await getMe()).body.environment);
    for (const forbidden of ["sk_test_secret_value_never_shown", ":memory:", "TURSO", "whsec_"]) expect(text).not.toContain(forbidden);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
  });

  it("cannot be changed by the client: query, headers and cookies are ignored", async () => {
    runAs("preview", true);
    const response = await getMe(
      { "x-vercel-env": "production", "x-environment": "production", cookie: "environment=production" },
      "http://localhost/api/agent/me?environment=production&VERCEL_ENV=production",
    );
    expect(response.body.environment.name).toBe("preview");
  });
});

describe("unverified environment", () => {
  it("stops the agent's commercial writes but keeps reads, help requests and logout", async () => {
    runAs("", true);
    const cookies = { [auth.AGENT_COOKIE]: token };
    const blocked = await runMiddleware("/api/agent/opportunities", { method: "POST", cookies });
    expect(blocked).toMatchObject({ status: 503, reached: false });
    expect(blocked.body).toEqual({
      error: "El entorno de ejecución no se ha podido verificar. Las operaciones comerciales están detenidas: solicita la intervención de Gabriel.",
      code: "environment_unverified",
    });
    for (const path of ["/api/agent/quotes", "/api/agent/quote-action", "/api/agent/orders", "/api/agent/payment-links", "/api/agent/deliveries", "/api/agent/deliverables"]) {
      expect((await runMiddleware(path, { method: "POST", cookies })).reached, path).toBe(false);
    }
    expect((await runMiddleware("/api/agent/orders", { method: "PATCH", cookies })).reached).toBe(false);
    expect((await runMiddleware("/api/agent/me", { cookies })).reached).toBe(true);
    expect((await runMiddleware("/api/agent/interventions", { method: "POST", cookies })).reached).toBe(true);
    expect((await runMiddleware("/api/agent/session", { method: "DELETE", cookies })).reached).toBe(true);
  });

  it("still lets Vera link her invitation and log in (identity is not a commercial operation)", async () => {
    runAs("", true);
    expect((await runMiddleware("/api/agent/session", { method: "POST" })).reached).toBe(true);
    expect((await runMiddleware("/api/agent/invitation", { method: "POST" })).reached).toBe(true);
  });

  it("refuses to generate a payment link even when called past the middleware", async () => {
    runAs("", true);
    const response = await call(paymentLinks.POST, { method: "POST", agentId, body: { action: "generate", orderId: randomUUID() } });
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("environment_unverified");
  });

  it("reports the stop rule in /api/agent/me", async () => {
    runAs("production", false);
    const environment = (await getMe()).body.environment;
    expect(environment).toMatchObject({ name: "unknown", verified: false, allowCommercialOperations: false, allowTestOperations: false });
  });
});

describe("simulated payments follow the environment", () => {
  it("are allowed in Preview and local development, never in Production or an unknown environment", () => {
    runAs("preview", true);
    expect(isSimulationAllowed()).toBe(true);
    runAs("", false);
    expect(isSimulationAllowed()).toBe(true);
    runAs("production", true);
    expect(isSimulationAllowed()).toBe(false);
    runAs("", true);
    expect(isSimulationAllowed()).toBe(false);
  });
});
