// Real vs test orders (S12, D9). A simulated or Stripe test payment never unlocks the delivery of a real order,
// in the business rules and in SQL. Live Stripe keys work only in Vercel Production. Sandbox testing stays
// possible with test orders, without touching real orders or real income.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, type Handler } from "@/lib/server/agents/test-helpers";
import { createFakeStripe, type FakeStripe } from "@/lib/server/agents/payments/stripe-fake";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
const TEST_ENV = { STRIPE_SECRET_KEY: "sk_test_fakeKey123", STRIPE_WEBHOOK_SECRET: "whsec_testSecret123", STRIPE_MODE: "test", PUBLIC_SITE_URL: "http://localhost:4321" };
const LIVE_ENV = { STRIPE_SECRET_KEY: "sk_live_realKey123", STRIPE_WEBHOOK_SECRET: "whsec_liveSecret123", STRIPE_MODE: "live", PUBLIC_SITE_URL: "https://disenocreativo.example" };
const useEnv = (env: Record<string, string>) => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
};
const RUNTIMES = {
  local: { VERCEL_ENV: "", PROD: false },
  preview: { VERCEL_ENV: "preview", PROD: true },
  production: { VERCEL_ENV: "production", PROD: true },
} as const;
const runtime = (name: keyof typeof RUNTIMES) => {
  vi.stubEnv("VERCEL_ENV", RUNTIMES[name].VERCEL_ENV);
  vi.stubEnv("PROD", RUNTIMES[name].PROD);
};
useEnv(TEST_ENV);
runtime("local");

const { getTurso } = await import("@/lib/turso");
const { evaluateEnvironment } = await import("@/lib/server/environment");
const { readStripeConfig } = await import("@/lib/server/agents/payments/stripe-config");
const { setStripeGatewayFactory } = await import("@/lib/server/agents/payments/stripe-gateway");
const dot = {
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  links: await import("@/pages/api/agent/payment-links"),
  deliveries: await import("@/pages/api/agent/deliveries"),
  me: await import("@/pages/api/agent/me"),
};
const owner = {
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  simulated: await import("@/pages/admin/api/user-vault/agents/simulated-payment"),
  overview: await import("@/pages/admin/api/user-vault/agents/overview"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
  orders: await import("@/pages/admin/api/user-vault/agents/orders"),
};

let dotId = "";
let fake: FakeStripe | undefined;
const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/x" });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown) => call(handler, { method, body, agentId: dotId });
const link = (orderId: string, action = "generate") => asDot(dot.links.POST, "POST", { orderId, action });

async function rows(sql: string, args: Array<string | number> = []) {
  return (await (await getTurso()).execute({ sql, args })).rows;
}
const sandboxOf = async (orderId: string) => Number((await rows("SELECT sandbox FROM agent_orders WHERE id = ?", [orderId]))[0].sandbox);
const versionOf = async (orderId: string) => Number((await rows("SELECT version FROM agent_orders WHERE id = ?", [orderId]))[0].version);
const sessionOf = async (orderId: string) => String((await rows("SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [orderId]))[0].stripe_session_id);
const deliver = async (orderId: string) => asDot(dot.deliveries.POST, "POST", { orderId, expectedVersion: await versionOf(orderId) });
const counts = async () => (await rows(`SELECT (SELECT COUNT(*) FROM agent_payments) AS payments, (SELECT COUNT(*) FROM agent_checkout_sessions) AS links,
  (SELECT COUNT(*) FROM agent_orders WHERE work_status = 'delivered') AS delivered`))[0];

/** An accepted order created in the current runtime (the runtime decides whether it is a test order). */
async function acceptedOrder(unitCents: number) {
  const opportunityId = randomUUID();
  expect((await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio", service: "Cartel para evento" })).status).toBe(201);
  let quote = (await asDot(dot.quotes.POST, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Diseño de cartel", quantity: 1, unitCents }],
    discountCents: 0, scope: "Cartel A3", deliveryDays: 3, revisionsIncluded: 1,
  })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Aceptado por correo (ficticio)" })).body.quote;
  const orderId = randomUUID();
  expect((await asDot(dot.orders.POST, "POST", { id: orderId, quoteId: quote.id })).status).toBe(201);
  return orderId;
}

beforeAll(async () => {
  await (await getTurso()).execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});

beforeEach(() => {
  setStripeGatewayFactory((config) => (fake ??= createFakeStripe(config)));
});

afterEach(() => {
  setStripeGatewayFactory(null);
  fake = undefined;
  useEnv(TEST_ENV);
  runtime("local");
});

describe("environments come from VERCEL_ENV", () => {
  it("allows live keys only in Vercel Production with a production build, and makes test orders only outside Production", () => {
    expect(evaluateEnvironment("production", true)).toEqual({ name: "production", liveAllowed: true, sandboxOrders: false });
    expect(evaluateEnvironment("preview", true)).toEqual({ name: "preview", liveAllowed: false, sandboxOrders: true });
    expect(evaluateEnvironment("development", false)).toEqual({ name: "development", liveAllowed: false, sandboxOrders: true });
    expect(evaluateEnvironment(undefined, false)).toEqual({ name: "development", liveAllowed: false, sandboxOrders: true });
    expect(evaluateEnvironment("", false)).toEqual({ name: "development", liveAllowed: false, sandboxOrders: true });
    // Ambiguous runtimes fail safe: orders are real and live keys stay blocked.
    expect(evaluateEnvironment(undefined, true)).toEqual({ name: "unknown", liveAllowed: false, sandboxOrders: false });
    expect(evaluateEnvironment("production", false)).toEqual({ name: "unknown", liveAllowed: false, sandboxOrders: false });
    expect(evaluateEnvironment("staging", true)).toEqual({ name: "unknown", liveAllowed: false, sandboxOrders: false });
  });

  it("rejects live keys in a Preview deploy even though it is a production build", () => {
    useEnv(LIVE_ENV);
    runtime("preview");
    expect(readStripeConfig()).toMatchObject({ status: "error", code: "live_requires_production" });
    runtime("production");
    expect(readStripeConfig()).toMatchObject({ status: "ready", mode: "live" });
  });

  it("refuses to create a live link outside Production and writes nothing", async () => {
    const orderId = await acceptedOrder(3000);
    useEnv(LIVE_ENV);
    runtime("preview");
    const before = await counts();
    const response = await link(orderId);
    expect(response.status).toBe(503);
    expect(fake?.created ?? 0).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it("marks orders created in Production as real, and orders created locally or in Preview as test orders", async () => {
    expect(await sandboxOf(await acceptedOrder(1000))).toBe(1);
    runtime("preview");
    expect(await sandboxOf(await acceptedOrder(1000))).toBe(1);
    runtime("production");
    const real = await acceptedOrder(1000);
    expect(await sandboxOf(real)).toBe(0);
    expect((await asDot(dot.orders.GET)).body.orders.find((order: { id: string }) => order.id === real)).toMatchObject({ sandbox: false });
  });
});

describe("a simulated payment never unlocks a real order", () => {
  it("refuses a simulated payment on a real order (409) and writes nothing", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    runtime("local");
    const before = await counts();
    const response = await asOwner(owner.simulated.POST, "POST", { id: randomUUID(), orderId });
    expect(response).toMatchObject({ status: 409, body: { code: "real_order" } });
    expect(await counts()).toEqual(before);
    expect((await deliver(orderId)).body.code).toBe("payment_required");
  });

  it("refuses a Stripe test link for a real order (Production with STRIPE_MODE=test) without calling Stripe", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    const before = await counts();
    const response = await link(orderId);
    expect(response).toMatchObject({ status: 409, body: { code: "test_link_real_order" } });
    expect(fake?.created ?? 0).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it("refuses a live link for a test order", async () => {
    const orderId = await acceptedOrder(2500);
    useEnv(LIVE_ENV);
    runtime("production");
    const response = await link(orderId);
    expect(response).toMatchObject({ status: 409, body: { code: "live_link_test_order" } });
    expect(fake?.created ?? 0).toBe(0);
  });

  it("still unlocks a real order with a real payment (manual), as before", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
    const delivered = await deliver(orderId);
    expect(delivered.status).toBe(200);
    expect(delivered.body.order).toMatchObject({ workStatus: "delivered", paymentStatus: "paid", paymentSimulated: false, sandbox: false });
  });
});

describe("SQL enforces the same rules", () => {
  const sqlError = /real order|order mode|sandbox is immutable/;

  it("rejects inserting a simulated payment for a real order", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    await expect((await getTurso()).execute({
      sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, status, simulated, created_at)
        VALUES (?, ?, ?, 'simulated', ?, 'payment', 2500, 'confirmed', 1, '2026-12-20T00:00:00.000Z')`,
      args: [randomUUID(), orderId, dotId, `sim_${randomUUID()}`],
    })).rejects.toThrow(sqlError);
    expect((await rows("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId]))[0].n).toBe(0);
  });

  it("rejects marking a real order as delivered without real payments covering it", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    await expect((await getTurso()).execute({ sql: "UPDATE agent_orders SET work_status = 'delivered' WHERE id = ?", args: [orderId] })).rejects.toThrow(sqlError);
    expect((await rows("SELECT work_status FROM agent_orders WHERE id = ?", [orderId]))[0].work_status).toBe("pending");
  });

  it("rejects a checkout link whose mode does not match the order", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    await expect((await getTurso()).execute({
      sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, created_at, updated_at)
        VALUES (?, ?, ?, 0, 2500, 'eur', 'creating', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z')`,
      args: [randomUUID(), orderId, dotId],
    })).rejects.toThrow(sqlError);
  });

  it("never lets a real order become a test order", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2500);
    await expect((await getTurso()).execute({ sql: "UPDATE agent_orders SET sandbox = 1 WHERE id = ?", args: [orderId] })).rejects.toThrow(sqlError);
    expect(await sandboxOf(orderId)).toBe(0);
  });
});

describe("sandbox testing keeps working with test orders", () => {
  it("pays a test order with a Stripe test link in Preview, unlocks its delivery and leaves real income untouched", async () => {
    runtime("preview");
    const orderId = await acceptedOrder(4200);
    const before = (await asDot(dot.me.GET)).body.metrics.collectedCents;
    expect((await link(orderId)).body.checkout.livemode).toBe(false);
    fake!.pay(await sessionOf(orderId));
    expect((await link(orderId, "refresh")).body.checkout.state).toBe("paid");
    const [payment] = await rows("SELECT provider, simulated FROM agent_payments WHERE order_id = ?", [orderId]);
    expect(payment).toMatchObject({ provider: "simulated", simulated: 1 });
    const delivered = await deliver(orderId);
    expect(delivered.body.order).toMatchObject({ workStatus: "delivered", paymentSimulated: true, sandbox: true });
    expect((await asDot(dot.me.GET)).body.metrics.collectedCents).toBe(before);
  });

  it("sends a test payment that reaches a real order (a link from before this rule) to Gabriel's review instead of recording it", async () => {
    const orderId = await acceptedOrder(2600);
    expect((await link(orderId)).status).toBe(201);
    // Simulate a link created before the rule existed: the order is turned real behind the triggers' back.
    const database = await getTurso();
    await database.execute("DROP TRIGGER agent_orders_sandbox_immutable");
    await database.execute({ sql: "UPDATE agent_orders SET sandbox = 0 WHERE id = ?", args: [orderId] });
    const { AGENT_ORDER_TRIGGERS } = await import("@/lib/turso");
    for (const statement of AGENT_ORDER_TRIGGERS) await database.execute(statement);
    fake!.pay(await sessionOf(orderId));
    const refreshed = await link(orderId, "refresh");
    expect(refreshed.body.checkout.state).toBe("needs_review");
    expect((await rows("SELECT status, review_reason FROM agent_checkout_sessions WHERE order_id = ?", [orderId]))[0]).toMatchObject({ status: "needs_review", review_reason: "order_mode_mismatch" });
    expect((await rows("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId]))[0].n).toBe(0);
    expect((await deliver(orderId)).body.code).toBe("payment_required");
  });
});

/** Every real commercial indicator Vera and Gabriel see. */
async function realFigures() {
  const mine = (await asDot(dot.me.GET)).body.metrics;
  const overview = (await asOwner(owner.overview.GET)).body.totals;
  const sales = (await asOwner(owner.sales.GET)).body.real;
  const pick = (m: Record<string, unknown>) => ({
    collectedCents: m.collectedCents, progressPercent: m.progressPercent, marginCents: m.marginCents, commissionsCents: m.commissionsCents,
    expensesCents: m.expensesCents, pendingIncomeCents: m.pendingIncomeCents, quotesSent: m.quotesSent, salesClosed: m.salesClosed,
    jobsInProgress: m.jobsInProgress, jobsDelivered: m.jobsDelivered, conversionRate: m.conversionRate,
  });
  return { mine: pick(mine), overview: pick(overview), sales: { totals: sales.totals, orders: sales.sales.map((sale: { orderId: string }) => sale.orderId).sort() } };
}

/** A real manual payment recorded on a test order before the rule existed (history), behind the trigger's back. */
async function historicalManualPayment(orderId: string, amountCents: number) {
  const database = await getTurso();
  await database.execute("DROP TRIGGER agent_payments_real_insert_needs_real_order");
  const id = randomUUID();
  await database.execute({
    sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, commission_cents, status, simulated, confirmed_by, confirmed_at, created_at)
      VALUES (?, ?, ?, 'manual', ?, 'payment', ?, 100, 'confirmed', 0, ?, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
    args: [id, orderId, dotId, `manual_${id}`, amountCents, OWNER],
  });
  const { AGENT_ORDER_TRIGGERS } = await import("@/lib/turso");
  for (const statement of AGENT_ORDER_TRIGGERS) await database.execute(statement);
  return id;
}

describe("test orders stay out of every real indicator (S13)", () => {
  it("leaves pending income, jobs, quotes, sales, margin and goal progress untouched while a test order is created, paid and delivered", async () => {
    runtime("production");
    await acceptedOrder(1500); // a real order, so the real figures are not all zero
    runtime("local");
    const before = await realFigures();
    const simulatedBefore = (await asDot(dot.me.GET)).body.metrics.simulated;
    const orderId = await acceptedOrder(3700);
    expect(await realFigures()).toEqual(before);
    expect((await asOwner(owner.simulated.POST, "POST", { id: randomUUID(), orderId })).status).toBe(201);
    expect((await deliver(orderId)).status).toBe(200);
    expect(await realFigures()).toEqual(before);
    // Shown apart, clearly as test data.
    expect((await asDot(dot.me.GET)).body.metrics.simulated).toEqual({ collectedCents: simulatedBefore.collectedCents + 3700, payments: simulatedBefore.payments + 1 });
    const testSale = (await asOwner(owner.sales.GET)).body.simulated.sales.find((sale: { orderId: string }) => sale.orderId === orderId);
    expect(testSale).toMatchObject({ simulated: true, sandbox: true, collectedCents: 3700, taxBaseCents: null, vatCents: null });
    const ownerOrder = (await asOwner(owner.orders.GET)).body.orders.find((order: { id: string }) => order.id === orderId);
    expect(ownerOrder).toMatchObject({ sandbox: true, workStatus: "delivered" });
  });

  it("keeps a historical real manual payment on a test order out of real income, unchanged and visible among the test data", async () => {
    const orderId = await acceptedOrder(2900);
    const before = await realFigures();
    const paymentId = await historicalManualPayment(orderId, 2900);
    const stored = await rows("SELECT * FROM agent_payments WHERE id = ?", [paymentId]);
    expect(await realFigures()).toEqual(before);
    const testSale = (await asOwner(owner.sales.GET)).body.simulated.sales.find((sale: { orderId: string }) => sale.orderId === orderId);
    expect(testSale).toMatchObject({ sandbox: true, simulated: true, collectedCents: 2900, commissionsCents: 100 });
    // A refund of that historical payment is still possible, and also stays out of real income.
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 900 })).status).toBe(201);
    expect(await realFigures()).toEqual(before);
    // History is never rewritten.
    expect(await rows("SELECT * FROM agent_payments WHERE id = ?", [paymentId])).toEqual(stored);
  });
});

describe("no real manual payment on a test order (S13)", () => {
  it("refuses it in the server (409) and writes nothing", async () => {
    const orderId = await acceptedOrder(2400);
    const before = await counts();
    const response = await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId });
    expect(response).toMatchObject({ status: 409, body: { code: "test_order" } });
    expect(await counts()).toEqual(before);
  });

  it("refuses it in the database", async () => {
    const orderId = await acceptedOrder(2400);
    await expect((await getTurso()).execute({
      sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, status, simulated, created_at)
        VALUES (?, ?, ?, 'manual', ?, 'payment', 2400, 'confirmed', 0, '2026-12-20T00:00:00.000Z')`,
      args: [randomUUID(), orderId, dotId, `manual_${randomUUID()}`],
    })).rejects.toThrow(/real payment on a test order/);
    expect((await rows("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId]))[0].n).toBe(0);
  });

  it("still accepts a real manual payment on a real order, as before", async () => {
    runtime("production");
    const orderId = await acceptedOrder(2400);
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
  });
});
