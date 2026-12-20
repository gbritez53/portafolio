// Stripe webhook (T3): signature over the raw body, the narrow Origin exemption, verification before confirming,
// repeated/concurrent/out-of-order events, pending/failed/expired sessions, refunds and test/live separation.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, runMiddleware, type Handler, makeOrderReal } from "@/lib/server/agents/test-helpers";
import { createFakeStripe, signedEvent, type FakeStripe } from "@/lib/server/agents/payments/stripe-fake";

const OWNER = "owner-user";
const WEBHOOK_SECRET = "whsec_testSecret123";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
const STRIPE_ENV = { STRIPE_SECRET_KEY: "sk_test_fakeKey123", STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_MODE: "test", PUBLIC_SITE_URL: "http://localhost:4321" };
for (const [key, value] of Object.entries(STRIPE_ENV)) vi.stubEnv(key, value);
vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

const { getTurso, AGENT_ORDER_TRIGGERS } = await import("@/lib/turso");
const { setStripeGatewayFactory, StripeGatewayError } = await import("@/lib/server/agents/payments/stripe-gateway");
const webhook = await import("@/pages/api/webhooks/stripe");
const dot = {
  opportunities: await import("@/pages/api/agent/opportunities"),
  quotes: await import("@/pages/api/agent/quotes"),
  quoteAction: await import("@/pages/api/agent/quote-action"),
  orders: await import("@/pages/api/agent/orders"),
  links: await import("@/pages/api/agent/payment-links"),
  me: await import("@/pages/api/agent/me"),
};
const owner = {
  access: await import("@/pages/admin/api/user-vault/agents/access"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  sales: await import("@/pages/admin/api/user-vault/agents/sales"),
};

let dotId = "";
let fake: FakeStripe;
const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/x" });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown) => call(handler, { method, body, agentId: dotId });

async function rows(sql: string, args: Array<string | number> = []) {
  return (await (await getTurso()).execute({ sql, args })).rows;
}
const n = async (sql: string, args: Array<string | number> = []) => Number((await rows(sql, args))[0].n);
const state = async () => [
  await n("SELECT COUNT(*) AS n FROM agent_payments"), await n("SELECT COUNT(*) AS n FROM agent_activity"),
  await n("SELECT COUNT(*) AS n FROM agent_stripe_events"), JSON.stringify(await rows("SELECT id, status FROM agent_checkout_sessions ORDER BY id")),
];

/** Sends a raw webhook request to the route, exactly as Stripe does: no Origin, the raw JSON body, Stripe-Signature. */
async function deliver(body: string, signature: string | null): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (signature !== null) headers.set("Stripe-Signature", signature);
  const request = new Request("http://localhost:4321/api/webhooks/stripe", { method: "POST", headers, body });
  const response = await (webhook.POST as unknown as (context: { request: Request }) => Promise<Response>)({ request });
  return { status: response.status, body: await response.json() };
}

function event(type: string, objectId: string, extra: Record<string, unknown> = {}, livemode = false, id = `evt_${randomUUID().replaceAll("-", "")}`) {
  return signedEvent(WEBHOOK_SECRET, { id, type, livemode, object: { id: objectId, object: type.startsWith("charge.") ? "charge" : "checkout.session", ...extra } });
}
const send = async (type: string, objectId: string, extra: Record<string, unknown> = {}, livemode = false, id?: string) => {
  const signed = event(type, objectId, extra, livemode, id);
  return deliver(signed.body, signed.signature);
};

async function orderWithLink(unitCents = 4000) {
  const opportunityId = randomUUID();
  await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio", service: "Tarjetas de visita" });
  let quote = (await asDot(dot.quotes.POST, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Diseño de tarjetas", quantity: 1, unitCents }],
    discountCents: 0, scope: "Tarjetas", deliveryDays: 2, revisionsIncluded: 1,
  })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Correo (ficticio)" })).body.quote;
  const orderId = randomUUID();
  expect((await asDot(dot.orders.POST, "POST", { id: orderId, quoteId: quote.id })).status).toBe(201);
  expect((await asDot(dot.links.POST, "POST", { orderId, action: "generate" })).status).toBe(201);
  const session = String((await rows("SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ? AND status = 'open'", [orderId]))[0].stripe_session_id);
  return { orderId, session };
}
const linkOf = async (orderId: string) => (await asDot(dot.orders.GET)).body.orders.find((row: { id: string }) => row.id === orderId);
const paymentsOf = (orderId: string) => rows("SELECT * FROM agent_payments WHERE order_id = ? ORDER BY created_at, rowid", [orderId]);

beforeAll(async () => {
  await (await getTurso()).execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});
beforeEach(() => setStripeGatewayFactory((config) => (fake ??= createFakeStripe(config))));
afterEach(() => {
  setStripeGatewayFactory(null);
  fake = undefined as unknown as FakeStripe;
  for (const [key, value] of Object.entries(STRIPE_ENV)) vi.stubEnv(key, value);
  vi.stubEnv("PROD", false);
  vi.stubEnv("VERCEL_ENV", "");
});

describe("middleware exemption", () => {
  it("lets only POST /api/webhooks/stripe through without Origin; every other write still needs it", async () => {
    expect(await runMiddleware("/api/webhooks/stripe", { method: "POST", origin: null })).toMatchObject({ reached: true });
    for (const [path, method] of [
      ["/api/webhooks/stripe", "PUT"], ["/api/webhooks/stripe", "DELETE"], ["/api/webhooks/stripe/", "POST"], ["/api/webhooks/stripe2", "POST"],
      ["/api/webhooks/other", "POST"], ["/api/agent/orders", "POST"], ["/api/agent/payment-links", "POST"], ["/admin/api/user-vault/agents/payments", "POST"],
    ] as const) {
      expect(await runMiddleware(path, { method, origin: null }), `${method} ${path}`).toMatchObject({ status: 403, reached: false });
    }
  });
});

describe("signature", () => {
  it("rejects a missing, invalid, tampered or stale signature without writing anything", async () => {
    const { session } = await orderWithLink();
    fake.pay(session);
    const before = await state();
    const signed = event("checkout.session.completed", session);
    expect((await deliver(signed.body, null)).status).toBe(400);
    expect((await deliver(signed.body, "t=1,v1=deadbeef")).status).toBe(400);
    expect((await deliver(signed.body.replace("checkout.session.completed", "checkout.session.expired"), signed.signature)).status).toBe(400);
    const wrongSecret = signedEvent("whsec_otherSecret", { id: "evt_x", type: "checkout.session.completed", livemode: false, object: { id: session } });
    expect((await deliver(wrongSecret.body, wrongSecret.signature)).status).toBe(400);
    const stale = signedEvent(WEBHOOK_SECRET, { id: "evt_old", type: "checkout.session.completed", livemode: false, object: { id: session } }, { timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect((await deliver(stale.body, stale.signature)).status).toBe(400);
    expect(await state()).toEqual(before);
  });

  it("answers 503 while Stripe is not configured, so Stripe retries later", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const signed = event("checkout.session.completed", "cs_test_x");
    expect((await deliver(signed.body, signed.signature)).status).toBe(503);
  });
});

describe("confirming payments", () => {
  it("confirms a paid session from Stripe's data with its real origin, fee and activity", async () => {
    const { orderId, session } = await orderWithLink(4000);
    fake.pay(session);
    expect(await send("checkout.session.completed", session)).toMatchObject({ status: 200, body: { received: true } });
    const [payment] = await paymentsOf(orderId);
    expect(payment).toMatchObject({ id: expect.any(String), kind: "payment", status: "confirmed", amount_cents: 4000, provider: "simulated", simulated: 1, confirmed_by: "stripe:webhook" });
    const [link] = await rows("SELECT status, payment_id, payment_intent_id, fee_cents, net_cents FROM agent_checkout_sessions WHERE order_id = ?", [orderId]);
    expect(link).toMatchObject({ status: "paid", payment_id: payment.id, payment_intent_id: `pi_fake_${session}`, fee_cents: 85, net_cents: 3915 });
    expect((await linkOf(orderId)).checkout.state).toBe("paid");
    expect(await n("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated' AND actor = 'system' AND actor_id = 'stripe'", [orderId])).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND actor = 'owner'", [orderId])).toBe(0);
  });

  it("never trusts the event payload: a signed 'paid' event for a session Stripe still has open confirms nothing", async () => {
    const { orderId, session } = await orderWithLink();
    expect((await send("checkout.session.completed", session, { payment_status: "paid", amount_total: 4000, status: "complete" })).status).toBe(200);
    expect(await paymentsOf(orderId)).toHaveLength(0);
    expect((await linkOf(orderId)).checkout.state).toBe("generated");
  });

  it("handles repeated, concurrent and out-of-order deliveries with a single payment", async () => {
    const { orderId, session } = await orderWithLink();
    fake.pay(session);
    const repeated = event("checkout.session.completed", session);
    const results = await Promise.all([deliver(repeated.body, repeated.signature), deliver(repeated.body, repeated.signature), send("checkout.session.async_payment_succeeded", session)]);
    for (const result of results) expect(result.status).toBe(200);
    expect((await deliver(repeated.body, repeated.signature)).body).toMatchObject({ duplicate: true });
    expect(await send("checkout.session.expired", session)).toMatchObject({ status: 200 });
    expect(await paymentsOf(orderId)).toHaveLength(1);
    expect((await linkOf(orderId)).checkout.state).toBe("paid");
    expect(await n("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated'", [orderId])).toBe(1);
  });

  it("sends a wrong amount or currency to Gabriel's review instead of confirming it", async () => {
    const wrongAmount = await orderWithLink(4000);
    fake.pay(wrongAmount.session, { amountTotal: 100 });
    await send("checkout.session.completed", wrongAmount.session);
    expect(await paymentsOf(wrongAmount.orderId)).toHaveLength(0);
    expect((await rows("SELECT status, review_reason FROM agent_checkout_sessions WHERE order_id = ?", [wrongAmount.orderId]))[0]).toMatchObject({ status: "needs_review", review_reason: "amount_mismatch" });
    expect((await linkOf(wrongAmount.orderId)).checkout.state).toBe("needs_review");

    const wrongCurrency = await orderWithLink(4000);
    fake.pay(wrongCurrency.session, { currency: "usd" });
    await send("checkout.session.completed", wrongCurrency.session);
    expect(await paymentsOf(wrongCurrency.orderId)).toHaveLength(0);
    expect((await rows("SELECT review_reason FROM agent_checkout_sessions WHERE order_id = ?", [wrongCurrency.orderId]))[0].review_reason).toBe("currency_mismatch");
  });

  it("keeps a pending (async) payment processing until Stripe confirms it, and shows a failed one", async () => {
    const pending = await orderWithLink();
    fake.processing(pending.session);
    await send("checkout.session.completed", pending.session);
    expect((await linkOf(pending.orderId)).checkout.state).toBe("processing");
    expect(await paymentsOf(pending.orderId)).toHaveLength(0);
    fake.pay(pending.session);
    await send("checkout.session.async_payment_succeeded", pending.session);
    expect((await linkOf(pending.orderId)).checkout.state).toBe("paid");

    const failed = await orderWithLink();
    fake.processing(failed.session);
    await send("checkout.session.completed", failed.session);
    fake.failAsync(failed.session);
    await send("checkout.session.async_payment_failed", failed.session);
    expect((await linkOf(failed.orderId)).checkout.state).toBe("failed");
    expect(await paymentsOf(failed.orderId)).toHaveLength(0);
    // Vera can generate a new link after a failure.
    expect((await asDot(dot.links.POST, "POST", { orderId: failed.orderId, action: "generate" })).status).toBe(201);
  });

  it("marks an expired session", async () => {
    const { orderId, session } = await orderWithLink();
    fake.expireNow(session);
    await send("checkout.session.expired", session);
    expect((await linkOf(orderId)).checkout).toMatchObject({ state: "expired", url: null });
  });

  it("turns a Stripe payment that lands after Gabriel's manual payment into a review case, never a second payment", async () => {
    // A manual payment needs a real order, which only takes live links (D9).
    for (const [key, value] of Object.entries({ STRIPE_SECRET_KEY: "sk_live_realKey123", STRIPE_MODE: "live", PUBLIC_SITE_URL: "https://example.test" })) vi.stubEnv(key, value);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
    const { orderId, session } = await orderWithLink();
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
    fake.pay(session); // The customer finished on the page before the expiry reached Stripe.
    await send("checkout.session.completed", session, {}, true);
    expect((await paymentsOf(orderId)).filter((row) => row.kind === "payment" && row.status === "confirmed")).toHaveLength(1);
    expect((await rows("SELECT status, review_reason FROM agent_checkout_sessions WHERE order_id = ?", [orderId]))[0]).toMatchObject({ status: "needs_review", review_reason: "duplicate_payment" });
    expect(await n("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'payment.duplicate'", [orderId])).toBe(1);
  });
});

describe("refunds", () => {
  it("records partial and full refunds once each, never above the payment", async () => {
    const { orderId, session } = await orderWithLink(5000);
    fake.pay(session);
    await send("checkout.session.completed", session);
    const intent = `pi_fake_${session}`;
    fake.refund(intent, 2000);
    const partial = event("charge.refunded", "ch_1", { payment_intent: intent });
    await deliver(partial.body, partial.signature);
    await deliver(partial.body, partial.signature);
    await send("charge.refunded", "ch_1", { payment_intent: intent });
    expect((await paymentsOf(orderId)).filter((row) => row.kind === "refund").map((row) => row.amount_cents)).toEqual([2000]);
    expect((await linkOf(orderId)).checkout).toMatchObject({ state: "partially_refunded", refundedCents: 2000 });

    fake.refund(intent, 3000);
    await send("charge.refunded", "ch_1", { payment_intent: intent });
    const refunds = (await paymentsOf(orderId)).filter((row) => row.kind === "refund");
    expect(refunds.map((row) => row.amount_cents)).toEqual([2000, 3000]);
    expect(refunds.every((row) => String(row.provider_ref).startsWith("stripe_test:re_") && row.confirmed_by === "stripe:webhook")).toBe(true);
    expect((await linkOf(orderId)).checkout.state).toBe("refunded");
    expect((await linkOf(orderId)).paymentStatus).toBe("refunded");
  });
});

describe("refund delivered before the payment (verifier B1)", () => {
  it("records the refund once the payment is confirmed, whatever the delivery order", async () => {
    const { orderId, session } = await orderWithLink(4000);
    fake.pay(session);
    const intent = `pi_fake_${session}`;
    fake.refund(intent, 4000);
    expect((await send("charge.refunded", "ch_1", { payment_intent: intent })).status).toBe(200);
    expect((await send("checkout.session.completed", session)).status).toBe(200);
    const payments = await paymentsOf(orderId);
    expect(payments.filter((row) => row.kind === "payment")).toHaveLength(1);
    expect(payments.filter((row) => row.kind === "refund").map((row) => row.amount_cents)).toEqual([4000]);
    expect((await linkOf(orderId)).checkout.state).toBe("refunded");
  });
});

describe("switching from test to live (verifier B2)", () => {
  const LIVE = { STRIPE_SECRET_KEY: "sk_live_fakeKey456", STRIPE_WEBHOOK_SECRET: "whsec_liveSecret456", STRIPE_MODE: "live", PUBLIC_SITE_URL: "https://example.test" };
  let fakes: Record<string, FakeStripe> = {};
  beforeEach(() => {
    fakes = {};
    setStripeGatewayFactory((config) => (fakes[config.mode] ??= createFakeStripe(config)));
  });
  const goLive = () => {
    for (const [key, value] of Object.entries(LIVE)) vi.stubEnv(key, value);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
  };
  const statusOf = async (orderId: string) => (await rows("SELECT livemode, status FROM agent_checkout_sessions WHERE order_id = ? ORDER BY created_at, rowid", [orderId])).map((row) => `${row.livemode}:${row.status}`);

  it("never hands out the open test link of a test order in live mode, nor creates a live one for it (D9)", async () => {
    const { orderId } = await orderWithLink(4000);
    goLive();
    const generated = await asDot(dot.links.POST, "POST", { orderId, action: "generate" });
    expect(generated).toMatchObject({ status: 409, body: { code: "live_link_test_order" } });
    expect(generated.body).not.toHaveProperty("checkout");
    expect(fakes.live?.created ?? 0).toBe(0);
  });

  it("closes the test link of a real order (from before D9) in live mode and creates a live link", async () => {
    // A real order that got a test link before the rule existed: built behind the triggers' back.
    const { orderId } = await orderWithLink(4000);
    const database = await getTurso();
    await database.execute("DROP TRIGGER agent_orders_sandbox_immutable");
    await database.execute({ sql: "UPDATE agent_orders SET sandbox = 0 WHERE id = ?", args: [orderId] });
    for (const statement of AGENT_ORDER_TRIGGERS) await database.execute(statement);
    goLive();
    const generated = await asDot(dot.links.POST, "POST", { orderId, action: "generate" });
    expect(generated.status).toBe(201);
    expect(generated.body.checkout).toMatchObject({ livemode: true, url: expect.stringContaining("cs_live_") });
    expect(await statusOf(orderId)).toEqual(["0:canceled", "1:open"]);
  });

  it("lets Gabriel record a manual payment and Vera refresh while a test link is still open in live mode", async () => {
    const first = await orderWithLink(4000);
    const second = await orderWithLink(4000);
    await makeOrderReal(second.orderId); // only a real order takes a manual payment (D9)
    goLive();
    const refreshed = await asDot(dot.links.POST, "POST", { orderId: first.orderId, action: "refresh" });
    expect(refreshed.status).toBe(200);
    // A link canceled by the mode switch reads «Enlace cancelado», no longer «caducado».
    expect(refreshed.body.checkout).toMatchObject({ state: "canceled", url: null });
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId: second.orderId })).status).toBe(201);
    expect(await statusOf(second.orderId)).toEqual(["0:canceled"]);
  });

  it("treats a session Stripe no longer knows as gone when closing it for a manual payment", async () => {
    const { orderId } = await orderWithLink(4000);
    await makeOrderReal(orderId); // only a real order takes a manual payment (D9)
    fakes.test.expireCheckoutSession = async () => { throw new StripeGatewayError("not_found", "No existe."); };
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
    expect(await statusOf(orderId)).toEqual(["0:canceled"]);
  });
});

describe("test and live separation", () => {
  it("ignores an event from the other mode without writing anything", async () => {
    const { session } = await orderWithLink();
    fake.pay(session);
    const before = await state();
    expect(await send("checkout.session.completed", session, {}, true)).toMatchObject({ status: 200, body: { ignored: "mode_mismatch" } });
    expect(await state()).toEqual(before);
  });

  it("keeps test payments out of real income and of the real sales of Autónomo", async () => {
    const { orderId, session } = await orderWithLink(6000);
    const metricsBefore = (await asDot(dot.me.GET)).body.metrics.collectedCents;
    fake.pay(session);
    await send("checkout.session.completed", session);
    expect((await asDot(dot.me.GET)).body.metrics.collectedCents).toBe(metricsBefore);
    const sales = (await asOwner(owner.sales.GET)).body;
    expect(sales.real.sales.some((sale: { orderId: string }) => sale.orderId === orderId)).toBe(false);
    expect(sales.simulated.sales.some((sale: { orderId: string }) => sale.orderId === orderId)).toBe(true);
  });

  it("acknowledges unrelated sessions and event types without touching agent data", async () => {
    const before = await state();
    expect(await send("checkout.session.completed", "cs_test_notours")).toMatchObject({ status: 200 });
    expect(await send("customer.created", "cus_1")).toMatchObject({ status: 200, body: { ignored: "unhandled_type" } });
    const after = await state();
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[3]).toBe(before[3]);
  });
});
