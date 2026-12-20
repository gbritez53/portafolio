// Independent verifier probes for T1: isolation, approval threshold, voiding, append-only, payments, redeem race.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call, fakeCookies, inProduction } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso } = await import("@/lib/turso");
const auth = await import("@/lib/server/agents/auth");
const session = await import("@/pages/api/agent/session");
const invitation = await import("@/pages/api/agent/invitation");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");
const orders = await import("@/pages/api/agent/orders");
const deliverables = await import("@/pages/api/agent/deliverables");
const deliveries = await import("@/pages/api/agent/deliveries");
const interventions = await import("@/pages/api/agent/interventions");
const activity = await import("@/pages/api/agent/activity");
const me = await import("@/pages/api/agent/me");
const { onRequest } = await import("@/middleware");

const TABLES = ["agents", "agent_sessions", "agent_invitations", "agent_settings", "agent_opportunities", "agent_quotes", "agent_quote_approvals",
  "agent_orders", "agent_deliveries", "agent_payments", "agent_activity", "agent_interventions"];

async function rows(sql: string, args: Array<string | number> = []) {
  const database = await getTurso();
  return (await database.execute({ sql, args })).rows;
}
async function snapshot() {
  const out: Record<string, unknown> = {};
  for (const table of TABLES) out[table] = JSON.stringify(await rows(`SELECT * FROM ${table} ORDER BY rowid`));
  return out;
}
const post = (handler: unknown, agentId: string, body: unknown) => call(handler as never, { method: "POST", agentId, body });
const patch = (handler: unknown, agentId: string, body: unknown) => call(handler as never, { method: "PATCH", agentId, body });
const get = (handler: unknown, agentId: string, url = "http://localhost/api/agent/x") => call(handler as never, { agentId, url });

const content = (unitCents: number, extra: Record<string, unknown> = {}) => ({
  items: [{ description: "Conversión de catálogo", quantity: 1, unitCents }], discountCents: 0, scope: "Catálogo a Excel", deliveryDays: 2, revisionsIncluded: 1, ...extra,
});
async function newOpportunity(agentId: string) {
  const id = randomUUID();
  expect((await post(opportunities.POST, agentId, { id, clientAlias: "Clara" })).status).toBe(201);
  return id;
}
async function newQuote(agentId: string, unitCents: number, opportunityId?: string, extra: Record<string, unknown> = {}) {
  const response = await post(quotes.POST, agentId, { id: randomUUID(), opportunityId: opportunityId ?? await newOpportunity(agentId), ...content(unitCents), ...extra });
  expect(response.status).toBe(201);
  return response.body.quote;
}
const act = (agentId: string, quote: { id: string; version: number }, action: string, extra: Record<string, unknown> = {}) =>
  post(quoteAction.POST, agentId, { id: quote.id, expectedVersion: quote.version, action, ...extra });
async function ownerDecides(quoteId: string, decision: string) {
  const database = await getTurso();
  const [quote] = await rows("SELECT agent_id, revision FROM agent_quotes WHERE id = ?", [quoteId]);
  await database.batch([
    { sql: "INSERT INTO agent_quote_approvals (id, quote_id, agent_id, revision, decision, decided_by, created_at) VALUES (?, ?, ?, ?, ?, 'owner', ?)", args: [randomUUID(), quoteId, String(quote.agent_id), Number(quote.revision), decision, new Date().toISOString()] },
    { sql: "UPDATE agent_quotes SET status = ?, version = version + 1 WHERE id = ?", args: [decision, quoteId] },
  ], "write");
  return (await get(quotes.GET, String(quote.agent_id))).body.quotes.find((q: { id: string }) => q.id === quoteId);
}
async function acceptedOrder(agentId: string, unitCents = 2500) {
  let quote = await newQuote(agentId, unitCents);
  quote = (await act(agentId, quote, "send")).body.quote;
  quote = (await act(agentId, quote, "accept", { evidence: "Correo de Clara" })).body.quote;
  const response = await post(orders.POST, agentId, { id: randomUUID(), quoteId: quote.id });
  expect(response.status).toBe(201);
  return response.body.order;
}
async function pay(orderId: string, agentId: string, amount: number, kind = "payment", provider = "manual") {
  await (await getTurso()).execute({
    sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, status, simulated, confirmed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
    args: [randomUUID(), orderId, agentId, provider, randomUUID(), kind, amount, provider === "simulated" ? 1 : 0, new Date().toISOString(), new Date().toISOString()],
  });
}

let a = "";
let b = "";
beforeAll(async () => {
  a = await auth.ensureAgent("dot", "Dot");
  b = await auth.ensureAgent("otro", "Otro");
});

describe("P1 isolation: agent B cannot read or touch agent A's rows", () => {
  it("every route answers 404/409/empty and the database is unchanged", async () => {
    const opp = await newOpportunity(a);
    const quote = await newQuote(a, 2500, opp);
    const order = await acceptedOrder(a);
    const ownOrderB = await acceptedOrder(b);
    const intervention = randomUUID();
    expect((await post(interventions.POST, a, { id: intervention, message: "Ayuda", entityType: "quote", entityId: quote.id })).status).toBe(201);
    const oppB = await newOpportunity(b);
    const before = await snapshot();

    const attempts: Array<[string, Promise<{ status: number; body: Record<string, any> }>]> = [
      ["patch opp", patch(opportunities.PATCH, b, { id: opp, expectedVersion: 1, notes: "x" })],
      ["create opp with A id", post(opportunities.POST, b, { id: opp, clientAlias: "B" })],
      ["quote on A opp", post(quotes.POST, b, { id: randomUUID(), opportunityId: opp, ...content(100) })],
      ["quote with A id", post(quotes.POST, b, { id: quote.id, opportunityId: oppB, ...content(100) })],
      ["patch quote", patch(quotes.PATCH, b, { id: quote.id, expectedVersion: quote.version, ...content(5) })],
      ["quote action", act(b, quote, "cancel")],
      ["order on A quote", post(orders.POST, b, { id: randomUUID(), quoteId: order.quoteId })],
      ["order with A id", post(orders.POST, b, { id: order.id, quoteId: ownOrderB.quoteId })],
      ["patch order", patch(orders.PATCH, b, { id: order.id, expectedVersion: order.version, workStatus: "ready" })],
      ["deliverable", post(deliverables.POST, b, { id: randomUUID(), orderId: order.id, name: "x", reference: "y" })],
      ["delivery", post(deliveries.POST, b, { orderId: order.id, expectedVersion: order.version })],
      ["intervention on A entity", post(interventions.POST, b, { id: randomUUID(), message: "x", entityType: "order", entityId: order.id })],
      ["intervention with A id", post(interventions.POST, b, { id: intervention, message: "x" })],
    ];
    for (const [label, promise] of attempts) {
      const response = await promise;
      expect([404, 409], label).toContain(response.status);
    }
    // ownOrderB's quote already has its order: the "order with A id" attempt is order_exists, not a write.
    const after = await snapshot();
    expect(after).toEqual(before);

    const lists = [
      (await get(opportunities.GET, b)).body.opportunities, (await get(quotes.GET, b)).body.quotes, (await get(orders.GET, b)).body.orders,
      (await get(interventions.GET, b)).body.interventions, (await get(activity.GET, b, `http://localhost/api/agent/activity?entityId=${quote.id}`)).body.activity,
    ];
    const text = JSON.stringify(lists);
    for (const id of [opp, quote.id, order.id, intervention, a]) expect(text).not.toContain(id);
  });

  it("every Dot handler refuses without locals.agentId (defense in depth behind the middleware)", async () => {
    for (const handler of [me.GET, opportunities.GET, opportunities.POST, opportunities.PATCH, quotes.GET, quotes.POST, quotes.PATCH, quoteAction.POST,
      orders.GET, orders.POST, orders.PATCH, deliverables.POST, deliveries.POST, interventions.GET, interventions.POST, activity.GET]) {
      expect((await call(handler as never, { method: "POST", body: {} })).status).toBe(401);
    }
  });
});

describe("P2 approval rule", () => {
  it("99,99 € sends, 100 € is blocked, 150 € goes to pending approval", async () => {
    const low = await newQuote(a, 9999);
    expect((await act(a, low, "send")).status).toBe(200);
    const edge = await newQuote(a, 10000);
    const before = await snapshot();
    expect((await act(a, edge, "send")).body).toMatchObject({ code: "approval_required" });
    expect(await snapshot()).toEqual(before);
    const big = await newQuote(a, 15000);
    const pending = await act(a, big, "request_approval");
    expect(pending.body.quote).toMatchObject({ status: "pending_approval", approvalState: "pending" });
    expect((await act(a, pending.body.quote, "send")).status).toBe(409);
  });

  it("is cumulative per opportunity: an extension crossing the threshold is blocked", async () => {
    const opp = await newOpportunity(a);
    let first = await newQuote(a, 6000, opp);
    first = (await act(a, first, "send")).body.quote;
    first = (await act(a, first, "accept", { evidence: "ok" })).body.quote;
    expect(first.status).toBe("accepted");
    const extension = await newQuote(a, 4000, opp);
    expect(extension.approvalRequired).toBe(true);
    expect((await act(a, extension, "send")).body.code).toBe("approval_required");
  });

  it("an approval is voided by a discount or amount change", async () => {
    const quote = await newQuote(a, 15000);
    await act(a, quote, "request_approval");
    const approved = await ownerDecides(quote.id, "approved");
    expect(approved.approvalState).toBe("approved");
    const discounted = await patch(quotes.PATCH, a, { id: quote.id, expectedVersion: approved.version, ...content(15000, { discountCents: 100 }) });
    expect(discounted.body.quote).toMatchObject({ status: "draft", revision: 2, approvalState: "required" });
    expect((await act(a, discounted.body.quote, "send")).body.code).toBe("approval_required");
  });

  it("totals sent by the client are ignored", async () => {
    const quote = await newQuote(a, 15000, undefined, { totalCents: 1, subtotalCents: 1, status: "approved", approvalState: "approved" });
    expect(quote).toMatchObject({ totalCents: 15000, status: "draft", approvalRequired: true });
  });

  it("Dot has no approve action and activity is append-only", async () => {
    const quote = await newQuote(a, 15000);
    expect((await act(a, quote, "approve")).status).toBe(400);
    const database = await getTurso();
    await expect(database.execute("UPDATE agent_activity SET result = 'x'")).rejects.toThrow(/append-only/);
    await expect(database.execute("DELETE FROM agent_activity")).rejects.toThrow(/append-only/);
  });
});

describe("P3 data rules", () => {
  it("a stale expectedVersion is a 409 and changes nothing", async () => {
    const quote = await newQuote(a, 2000);
    await patch(quotes.PATCH, a, { id: quote.id, expectedVersion: quote.version, ...content(2100) });
    const before = await snapshot();
    const stale = await patch(quotes.PATCH, a, { id: quote.id, expectedVersion: quote.version, ...content(2200) });
    expect(stale).toMatchObject({ status: 409, body: { code: "version_conflict" } });
    expect(await snapshot()).toEqual(before);
  });

  it("delivery needs a confirmed payment; a refund blocks it again; simulated does not count as real", async () => {
    const order = await inProduction(() => acceptedOrder(a, 2500));
    const before = await snapshot();
    expect((await post(deliveries.POST, a, { orderId: order.id, expectedVersion: order.version })).body.code).toBe("payment_required");
    expect(await snapshot()).toEqual(before);
    await pay(order.id, a, 2500);
    await pay(order.id, a, 2500, "refund");
    expect((await post(deliveries.POST, a, { orderId: order.id, expectedVersion: order.version })).body.code).toBe("payment_required");
    const simulatedOrder = await acceptedOrder(a, 2500);
    await pay(simulatedOrder.id, a, 2500, "payment", "simulated");
    const metricsBefore = (await get(me.GET, a)).body.metrics.collectedCents;
    expect((await post(deliveries.POST, a, { orderId: simulatedOrder.id, expectedVersion: simulatedOrder.version })).status).toBe(200);
    expect((await get(me.GET, a)).body.metrics.collectedCents).toBe(metricsBefore);
    expect(metricsBefore).toBe(0); // 2500 paid - 2500 refunded
  });
});

describe("P4 auth", () => {
  it("two concurrent redeems of one code: exactly one wins", async () => {
    const agent = await auth.ensureAgent("carrera", "Carrera");
    const { code } = (await auth.createInvitation(agent))!;
    const [first, second] = await Promise.all([
      call(invitation.POST as never, { method: "POST", body: { code, passphrase: "primera-frase-de-acceso-1" }, ip: "198.51.100.1" }),
      call(invitation.POST as never, { method: "POST", body: { code, passphrase: "segunda-frase-de-acceso-2" }, ip: "198.51.100.2" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 400]);
    const winner = first.status === 200 ? "primera-frase-de-acceso-1" : "segunda-frase-de-acceso-2";
    const loser = first.status === 200 ? "segunda-frase-de-acceso-2" : "primera-frase-de-acceso-1";
    expect(Number((await rows("SELECT COUNT(*) AS n FROM agent_activity WHERE agent_id = ? AND action = 'invitation.redeemed'", [agent]))[0].n)).toBe(1);
    expect((await call(session.POST as never, { method: "POST", body: { handle: "carrera", passphrase: loser }, ip: "198.51.100.3" })).status).toBe(401);
    expect((await call(session.POST as never, { method: "POST", body: { handle: "carrera", passphrase: winner }, ip: "198.51.100.3" })).status).toBe(200);
    expect(JSON.stringify([first.body, second.body])).not.toContain(code);
  });

  it("redeem is rate limited per IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await call(invitation.POST as never, { method: "POST", body: { code: "x".repeat(43), passphrase: "frase-de-acceso-larga" }, ip: "198.51.100.99" })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("suspension takes effect on the next request of a live session", async () => {
    const agent = await auth.ensureAgent("susp", "Susp");
    const { code } = (await auth.createInvitation(agent))!;
    await call(invitation.POST as never, { method: "POST", body: { code, passphrase: "frase-de-acceso-larga-1" }, ip: "198.51.100.50" });
    const cookies = fakeCookies();
    await call(session.POST as never, { method: "POST", body: { handle: "susp", passphrase: "frase-de-acceso-larga-1" }, cookies, ip: "198.51.100.50" });
    const token = cookies.jar.get(auth.AGENT_COOKIE)!;
    expect(await auth.resolveAgentSession(token)).toBe(agent);
    await auth.suspendAgent(agent);
    expect(await auth.resolveAgentSession(token)).toBeNull();
    await auth.activateAgent(agent);
    expect(await auth.resolveAgentSession(token)).toBeNull(); // sessions were deleted
  });

  it("cookie options match the spec", () => {
    expect(auth.agentCookieOptions).toMatchObject({ httpOnly: true, sameSite: "strict", path: "/api/agent", maxAge: 43200 });
  });

  it("middleware: an encoded agent path skips the agent branch but the handler still refuses", async () => {
    const url = new URL("http://localhost/api/%61gent/me");
    let reached = false;
    const response = await (onRequest as unknown as (c: unknown, n: () => Promise<Response>) => Promise<Response>)(
      { url, request: new Request(url), cookies: fakeCookies(), locals: {} },
      async () => { reached = true; return new Response("{}"); },
    );
    expect(response.status).toBe(200);
    expect(reached).toBe(true); // middleware passed it through; handlers re-check locals.agentId (see P1)
  });
});
