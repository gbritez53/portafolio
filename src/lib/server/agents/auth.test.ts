// Frontera de autenticacion de agentes: invitacion, login, sesiones, suspension y middleware, sobre libsql en memoria.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, fakeCookies } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso } = await import("@/lib/turso");
const auth = await import("@/lib/server/agents/auth");
const session = await import("@/pages/api/agent/session");
const invitation = await import("@/pages/api/agent/invitation");
const me = await import("@/pages/api/agent/me");
const { onRequest } = await import("@/middleware");
const { createSiteSession, SESSION_COOKIE } = await import("@/lib/site-session");

const PASSPHRASE = "frase-de-acceso-de-dot-2026";
let dotId = "";

async function one(sql: string, args: Array<string | number> = []) {
  const database = await getTurso();
  return (await database.execute({ sql, args })).rows[0];
}

async function count(sql: string, args: Array<string | number> = []) {
  return Number((await one(sql, args))?.n ?? 0);
}

async function redeem(code: string, passphrase = PASSPHRASE, ip = "198.51.100.10") {
  return call(invitation.POST, { method: "POST", body: { code, passphrase }, ip });
}

async function login(handle = "dot", passphrase = PASSPHRASE, ip = "198.51.100.20") {
  const cookies = fakeCookies();
  const response = await call(session.POST, { method: "POST", body: { handle, passphrase }, cookies, ip });
  return { ...response, cookies, token: cookies.jar.get(auth.AGENT_COOKIE) };
}

type MiddlewareContext = { url: URL; request: Request; cookies: ReturnType<typeof fakeCookies>; locals: Record<string, unknown> };
async function runMiddleware(path: string, init: { method?: string; cookies?: Record<string, string>; origin?: string } = {}) {
  const url = new URL(`http://localhost${path}`);
  const method = init.method ?? "GET";
  const headers = new Headers();
  if (method !== "GET") headers.set("origin", init.origin ?? "http://localhost");
  const context: MiddlewareContext = { url, request: new Request(url, { method, headers }), cookies: fakeCookies(init.cookies), locals: {} };
  let reached = false;
  const response = await (onRequest as unknown as (c: MiddlewareContext, n: () => Promise<Response>) => Promise<Response>)(context, async () => {
    reached = true;
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  });
  return { status: response.status, body: await response.json(), reached, locals: context.locals };
}

beforeAll(async () => {
  dotId = await auth.ensureAgent("dot", "Dot");
});

describe("agent seed", () => {
  it("creates Dot as pending without credentials, once", async () => {
    expect(await auth.ensureAgent("dot", "Dot")).toBe(dotId);
    expect(await one("SELECT status, passphrase_hash FROM agents WHERE id = ?", [dotId])).toMatchObject({ status: "pending", passphrase_hash: null });
    expect(await one("SELECT goal_cents, approval_threshold_cents FROM agent_settings WHERE agent_id = ?", [dotId])).toMatchObject({ goal_cents: 6000, approval_threshold_cents: 10000 });
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE agent_id = ? AND action = 'agent.created'", [dotId])).toBe(1);
  });

  it("a pending agent without credential cannot log in", async () => {
    const response = await login("dot", PASSPHRASE, "198.51.100.30");
    expect(response.status).toBe(401);
    expect(response.token).toBeUndefined();
  });
});

describe("invitation", () => {
  it("stores only the hash and is single use", async () => {
    const created = await auth.createInvitation(dotId, "owner-user");
    expect(created?.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await count("SELECT COUNT(*) AS n FROM agent_invitations WHERE code_hash = ?", [created!.code])).toBe(0);

    const first = await redeem(created!.code);
    expect(first).toMatchObject({ status: 200, body: { ok: true, handle: "dot" } });
    expect(await one("SELECT status FROM agents WHERE id = ?", [dotId])).toMatchObject({ status: "active" });
    const hash = (await one("SELECT passphrase_hash FROM agents WHERE id = ?", [dotId]))?.passphrase_hash;
    expect(String(hash)).toMatch(/^scrypt\$/);

    const second = await redeem(created!.code, "otra-frase-distinta-muy-larga");
    expect(second.status).toBe(400);
    expect(second.body.error).toMatch(/no es válida/);
    expect((await one("SELECT passphrase_hash FROM agents WHERE id = ?", [dotId]))?.passphrase_hash).toBe(hash);
  });

  it("rejects a wrong or expired code and a short passphrase without changes", async () => {
    const before = await one("SELECT passphrase_hash, version FROM agents WHERE id = ?", [dotId]);
    expect((await redeem("x".repeat(43))).status).toBe(400);
    expect((await redeem("a", "corta")).status).toBe(400);

    const created = await auth.createInvitation(dotId);
    const database = await getTurso();
    await database.execute({ sql: "UPDATE agent_invitations SET expires_at = ? WHERE agent_id = ? AND used_at IS NULL", args: [Date.now() - 1, dotId] });
    expect((await redeem(created!.code)).status).toBe(400);
    expect(await one("SELECT passphrase_hash, version FROM agents WHERE id = ?", [dotId])).toEqual(before);
  });

  it("a new invitation invalidates the previous unused one", async () => {
    const old = await auth.createInvitation(dotId);
    await auth.createInvitation(dotId);
    expect((await redeem(old!.code)).status).toBe(400);
  });
});

describe("login and sessions", () => {
  it("logs in with handle and passphrase and sets an HttpOnly-scoped cookie token stored only hashed", async () => {
    const response = await login();
    expect(response.status).toBe(200);
    expect(response.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await count("SELECT COUNT(*) AS n FROM agent_sessions WHERE token_hash = ?", [response.token!])).toBe(0);
    expect(auth.agentCookieOptions).toMatchObject({ httpOnly: true, sameSite: "strict", path: "/api/agent", maxAge: 12 * 60 * 60 });
    const status = await call(session.GET, { cookies: response.cookies });
    expect(status.body).toEqual({ authenticated: true });
  });

  it("answers login failures generically", async () => {
    const wrongPass = await login("dot", "frase-incorrecta-pero-larga", "198.51.100.40");
    const unknown = await login("nadie", PASSPHRASE, "198.51.100.40");
    expect(wrongPass.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrongPass.body.error).toBe(unknown.body.error);
  });

  it("rate limits failed attempts per IP, even with the right passphrase afterwards", async () => {
    const ip = "198.51.100.50";
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await login("dot", "frase-incorrecta-pero-larga", ip)).status).toBe(401);
    }
    const blocked = await login("dot", PASSPHRASE, ip);
    expect(blocked.status).toBe(429);
    expect(blocked.token).toBeUndefined();
  });

  it("an expired session is rejected", async () => {
    const { token } = await login();
    const database = await getTurso();
    await database.execute({ sql: "UPDATE agent_sessions SET expires_at = ? WHERE agent_id = ?", args: [Date.now() - 1, dotId] });
    expect(await auth.resolveAgentSession(token)).toBeNull();
    expect((await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: token! } })).status).toBe(401);
  });

  it("a revoked session gets 401", async () => {
    const { token } = await login();
    expect((await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: token! } })).status).toBe(200);
    expect(await auth.revokeSessions(dotId, "owner-user")).toBeGreaterThanOrEqual(1);
    expect((await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: token! } })).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM agent_activity WHERE agent_id = ? AND action = 'agent.sessions_revoked'", [dotId])).toBe(1);
  });

  it("logout deletes the session", async () => {
    const { token, cookies } = await login();
    expect((await call(session.DELETE, { method: "DELETE", cookies })).status).toBe(200);
    expect(cookies.jar.has(auth.AGENT_COOKIE)).toBe(false);
    expect(await auth.resolveAgentSession(token)).toBeNull();
  });

  it("a suspended agent gets 401 and cannot log in until reactivated", async () => {
    const { token } = await login();
    expect(await auth.suspendAgent(dotId, "owner-user")).toBe("suspended");
    expect((await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: token! } })).status).toBe(401);
    expect((await login("dot", PASSPHRASE, "198.51.100.60")).status).toBe(401);
    expect(await count("SELECT COUNT(*) AS n FROM agent_sessions WHERE agent_id = ?", [dotId])).toBe(0);

    expect(await auth.activateAgent(dotId, "owner-user")).toBe("active");
    expect((await login("dot", PASSPHRASE, "198.51.100.60")).status).toBe(200);
  });

  it("reset access clears the credential and sessions and issues a new invitation", async () => {
    const { token } = await login();
    const reset = await auth.resetAccess(dotId, "owner-user");
    expect(reset?.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await one("SELECT status, passphrase_hash FROM agents WHERE id = ?", [dotId])).toMatchObject({ status: "pending", passphrase_hash: null });
    expect(await auth.resolveAgentSession(token)).toBeNull();
    expect((await login("dot", PASSPHRASE, "198.51.100.70")).status).toBe(401);

    expect((await redeem(reset!.code, "nueva-frase-de-acceso-larga")).status).toBe(200);
    expect((await login("dot", "nueva-frase-de-acceso-larga", "198.51.100.70")).status).toBe(200);
  });

  it("owner functions report unknown agents", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect(await auth.createInvitation(missing)).toBeNull();
    expect(await auth.resetAccess(missing)).toBeNull();
    expect(await auth.revokeSessions(missing)).toBeNull();
    expect(await auth.suspendAgent(missing)).toBeNull();
  });
});

describe("middleware boundary", () => {
  it("requires an agent session on every non-public /api/agent path", async () => {
    for (const [path, method] of [["/api/agent/me", "GET"], ["/api/agent/opportunities", "POST"], ["/api/agent/activity", "GET"], ["/api/agent/session", "DELETE"], ["/api/agent/unknown", "GET"], ["/api/agent", "GET"]] as const) {
      const response = await runMiddleware(path, { method });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.reached).toBe(false);
    }
  });

  it("lets only login, session status and invitation redeem through without a session", async () => {
    for (const [path, method] of [["/api/agent/session", "POST"], ["/api/agent/session", "GET"], ["/api/agent/invitation", "POST"]] as const) {
      expect((await runMiddleware(path, { method })).reached, `${method} ${path}`).toBe(true);
    }
  });

  it("still enforces the same-origin check on agent writes", async () => {
    const response = await runMiddleware("/api/agent/session", { method: "POST", origin: "https://evil.example" });
    expect(response.status).toBe(403);
    expect(response.reached).toBe(false);
  });

  it("an agent session never opens /admin APIs (admin 401 unchanged)", async () => {
    const { token } = await login("dot", "nueva-frase-de-acceso-larga", "198.51.100.80");
    for (const path of ["/admin/api/user-vault/clients", "/admin/api/users", "/admin/api/user-vault/agents/overview"]) {
      const response = await runMiddleware(path, { cookies: { [auth.AGENT_COOKIE]: token! } });
      expect(response).toMatchObject({ status: 401, reached: false, body: { error: "Introduce la contraseña maestra para entrar." } });
    }
  });

  it("a panel session does not open the agent API", async () => {
    const panelToken = await createSiteSession();
    const response = await runMiddleware("/api/agent/me", { cookies: { [SESSION_COOKIE]: panelToken } });
    expect(response.status).toBe(401);
    expect(response.reached).toBe(false);
  });

  it("resolves the agent into locals and the handler serves its mission", async () => {
    const { token } = await login("dot", "nueva-frase-de-acceso-larga", "198.51.100.80");
    const response = await runMiddleware("/api/agent/me", { cookies: { [auth.AGENT_COOKIE]: token! } });
    expect(response.locals.agentId).toBe(dotId);
    const mission = await call(me.GET, { agentId: dotId });
    expect(mission.status).toBe(200);
    expect(mission.body.agent).toEqual({ id: dotId, handle: "dot", displayName: "Dot", commercialName: "", label: "Dot", status: "active" });
    expect(mission.body.mission).toMatchObject({ goalCents: 6000, approvalThresholdCents: 10000, currency: "EUR", timezone: "Europe/Madrid" });
    expect(mission.body.mission.commercial).toEqual({ launchStrategy: "", pricingGuidelines: "", preferSmallQuickJobs: true, freePricingNoMinimum: true });
    expect(mission.body.mission.autonomy).toMatch(/100,00\s€/);
    expect(JSON.stringify(mission.body)).not.toMatch(/scrypt|passphrase|hash/i);
  });
});
