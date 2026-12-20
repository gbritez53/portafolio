// Stripe payment links from /dot (T2): generation, reuse, renewal, rules, permissions, concurrency and the
// coordination with manual payments. Stripe is an in-memory fake; no network, no real database.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, inProduction, type Handler } from "@/lib/server/agents/test-helpers";
import { createFakeStripe, type FakeStripe } from "@/lib/server/agents/payments/stripe-fake";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);
const STRIPE_ENV = { STRIPE_SECRET_KEY: "sk_test_fakeKey123", STRIPE_WEBHOOK_SECRET: "whsec_testSecret123", STRIPE_MODE: "test", PUBLIC_SITE_URL: "http://localhost:4321" };
for (const [key, value] of Object.entries(STRIPE_ENV)) vi.stubEnv(key, value);

const { getTurso } = await import("@/lib/turso");
const { setStripeGatewayFactory } = await import("@/lib/server/agents/payments/stripe-gateway");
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
  approvals: await import("@/pages/admin/api/user-vault/agents/approvals"),
  payments: await import("@/pages/admin/api/user-vault/agents/payments"),
  orders: await import("@/pages/admin/api/user-vault/agents/orders"),
};

let dotId = "";
let fake: FakeStripe;
const asOwner = (handler: Handler | undefined, method = "GET", body?: unknown) =>
  call(handler, { method, body, userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/x" });
const asDot = (handler: Handler | undefined, method = "GET", body?: unknown, agentId = dotId) => call(handler, { method, body, agentId });
const link = (orderId: string, action = "generate", extra: Record<string, unknown> = {}, agentId = dotId) =>
  asDot(dot.links.POST, "POST", { orderId, action, ...extra }, agentId);

async function rows(sql: string, args: Array<string | number> = []) {
  return (await (await getTurso()).execute({ sql, args })).rows;
}

async function quoteFor(unitCents: number) {
  const opportunityId = randomUUID();
  expect((await asDot(dot.opportunities.POST, "POST", { id: opportunityId, clientAlias: "Cliente ficticio", service: "Logotipo para cafetería" })).status).toBe(201);
  return (await asDot(dot.quotes.POST, "POST", {
    id: randomUUID(), opportunityId, items: [{ description: "Diseño de logotipo", quantity: 1, unitCents }],
    discountCents: 0, scope: "Logotipo y variantes", deliveryDays: 3, revisionsIncluded: 2,
  })).body.quote as { id: string; version: number; revision: number };
}

async function orderFromQuote(quoteId: string) {
  const orderId = randomUUID();
  expect((await asDot(dot.orders.POST, "POST", { id: orderId, quoteId })).status).toBe(201);
  return orderId;
}

/** Accepted order; amounts at or above the limit go through Gabriel's approval first. */
async function acceptedOrder(unitCents: number) {
  let quote = await quoteFor(unitCents);
  if (unitCents >= 10000) {
    quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "request_approval" })).body.quote;
    const approved = await asOwner(owner.approvals.POST, "POST", { quoteId: quote.id, expectedVersion: quote.version, revision: quote.revision, decision: "approved" });
    expect(approved.status).toBe(200);
    quote = approved.body.quote;
  }
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "send" })).body.quote;
  quote = (await asDot(dot.quoteAction.POST, "POST", { id: quote.id, expectedVersion: quote.version, action: "accept", evidence: "Aceptado por correo (ficticio)" })).body.quote;
  return orderFromQuote(quote.id);
}

const sessionOf = async (orderId: string) => String((await rows("SELECT stripe_session_id FROM agent_checkout_sessions WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [orderId]))[0].stripe_session_id);
const counts = async () => (await rows(`SELECT (SELECT COUNT(*) FROM agent_payments) AS payments, (SELECT COUNT(*) FROM agent_checkout_sessions) AS links,
  (SELECT COUNT(*) FROM agent_activity) AS activity`))[0];

beforeAll(async () => {
  await (await getTurso()).execute(`INSERT INTO vault_users (id, name, status) VALUES ('${OWNER}', 'Gabriel', 'active')`);
  dotId = (await asOwner(owner.access.POST, "POST", { action: "ensure" })).body.agent.id;
});

beforeEach(() => {
  setStripeGatewayFactory((config) => (fake ??= createFakeStripe(config)));
});

afterEach(() => {
  setStripeGatewayFactory(null);
  fake = undefined as unknown as FakeStripe;
  for (const [key, value] of Object.entries(STRIPE_ENV)) vi.stubEnv(key, value);
  vi.stubEnv("PROD", false);
  vi.stubEnv("VERCEL_ENV", "");
});

describe("generating a payment link", () => {
  it("creates a Checkout Session with the order's amount in cents, EUR, price_data, reference, minimal metadata and both pages", async () => {
    const orderId = await acceptedOrder(4500);
    const response = await link(orderId);
    expect(response.status).toBe(201);
    const input = fake.createInputs[0];
    expect(input).toMatchObject({
      amountCents: 4500,
      productName: "Logotipo para cafetería",
      successUrl: "http://localhost:4321/pago/exito?session_id={CHECKOUT_SESSION_ID}",
      cancelUrl: "http://localhost:4321/pago/cancelado",
    });
    expect(input.description).toMatch(/^Pedido PED-/);
    expect(Object.keys(input.metadata).sort()).toEqual(["checkout_id", "order_code", "order_id"]);
    expect(input.metadata.order_id).toBe(orderId);
    expect(input.idempotencyKey).toBe(`agent-checkout:${input.metadata.checkout_id}`);
    const lifetime = input.expiresAt - Math.floor(Date.now() / 1000);
    expect(lifetime).toBeGreaterThan(30 * 60);
    expect(lifetime).toBeLessThanOrEqual(24 * 60 * 60);
    expect(response.body.checkout).toMatchObject({ state: "generated", amountCents: 4500, livemode: false, url: expect.stringContaining("https://checkout.stripe.com/") });
    // Vera never receives Stripe identifiers or fees.
    expect(response.body.checkout).not.toHaveProperty("stripeSessionId");
    expect(response.body.checkout).not.toHaveProperty("feeCents");
    // The hosted URL necessarily contains the session id; nothing else in the payload does.
    expect(JSON.stringify({ ...response.body, checkout: { ...response.body.checkout, url: null }, order: { ...response.body.order, checkout: null } })).not.toContain("cs_test_");
    const [activity] = await rows("SELECT actor, action FROM agent_activity WHERE entity_id = ? AND action LIKE 'payment_link.%'", [orderId]);
    expect(activity).toMatchObject({ actor: "agent", action: "payment_link.created" });
  });

  it("ignores any amount sent by the browser and reuses the active link instead of creating another", async () => {
    const orderId = await acceptedOrder(3000);
    const first = await link(orderId, "generate", { amountCents: 1, amount: 1, currency: "usd" });
    const second = await link(orderId, "generate", { amountCents: 1 });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.checkout.id).toBe(first.body.checkout.id);
    expect(fake.created).toBe(1);
    expect(fake.createInputs[0].amountCents).toBe(3000);
    expect(Number((await rows("SELECT amount_cents FROM agent_checkout_sessions WHERE order_id = ?", [orderId]))[0].amount_cents)).toBe(3000);
  });

  it("refuses another agent's order without creating anything", async () => {
    const orderId = await acceptedOrder(2000);
    const before = await counts();
    const response = await link(orderId, "generate", {}, randomUUID());
    expect(response.status).toBe(404);
    expect(fake.created).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it("works below and above the approval limit when the approval exists, and refuses an unapproved quote above it", async () => {
    expect((await link(await acceptedOrder(9999))).status).toBe(201);
    expect((await link(await acceptedOrder(15000))).status).toBe(201);
    // A quote above the limit forced to accepted without Gabriel's decision (data tampering) never gets a link.
    const quote = await quoteFor(25000);
    await (await getTurso()).execute({ sql: "UPDATE agent_quotes SET status = 'accepted', accepted_at = 'x' WHERE id = ?", args: [quote.id] });
    const orderId = await orderFromQuote(quote.id);
    const before = fake.created;
    const response = await link(orderId);
    expect(response).toMatchObject({ status: 409, body: { code: "approval_required" } });
    expect(fake.created).toBe(before);
  });

  it("refuses paid, cancelled and tampered-amount orders, and orders whose quote no longer matches", async () => {
    const paid = await inProduction(() => acceptedOrder(2500));
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId: paid })).status).toBe(201);
    expect((await link(paid)).body.code).toBe("already_paid");

    const cancelled = await acceptedOrder(2500);
    await (await getTurso()).execute({ sql: "UPDATE agent_orders SET work_status = 'cancelled' WHERE id = ?", args: [cancelled] });
    expect((await link(cancelled)).body.code).toBe("order_cancelled");

    const tampered = await acceptedOrder(2500);
    await (await getTurso()).execute({ sql: "UPDATE agent_orders SET amount_cents = 1 WHERE id = ?", args: [tampered] });
    expect((await link(tampered)).body.code).toBe("amount_mismatch");
    expect(fake.created).toBe(0);
  });

  it("is unavailable without a valid Stripe configuration, and live mode is refused outside production", async () => {
    const orderId = await acceptedOrder(2000);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await link(orderId)).toMatchObject({ status: 503, body: { code: "stripe_unavailable" } });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_realKey123");
    expect((await link(orderId)).body.code).toBe("stripe_unavailable");
    vi.stubEnv("STRIPE_MODE", "live");
    expect((await link(orderId)).body.code).toBe("stripe_unavailable");
    expect(fake).toBeUndefined();
  });

  it("creates a single session under concurrent requests", async () => {
    const orderId = await acceptedOrder(2200);
    const responses = await Promise.all([link(orderId), link(orderId), link(orderId)]);
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    for (const response of responses) expect([200, 201, 409]).toContain(response.status);
    expect(fake.created).toBe(1);
    expect(Number((await rows("SELECT COUNT(*) AS n FROM agent_checkout_sessions WHERE order_id = ? AND status IN ('creating', 'open', 'processing')", [orderId]))[0].n)).toBe(1);
  });

  it("frees the order after a Stripe failure and resumes a stale creation with the same idempotency key", async () => {
    const orderId = await acceptedOrder(2300);
    fake = createFakeStripe({ status: "ready", mode: "test", secretKey: "sk_test_fakeKey123", webhookSecret: "whsec_testSecret123", siteUrl: "http://localhost:4321", keyFingerprint: "x" });
    fake.failNextCreate = true;
    expect(await link(orderId)).toMatchObject({ status: 502, body: { code: "stripe_error" } });
    expect((await rows("SELECT status FROM agent_checkout_sessions WHERE order_id = ?", [orderId]))[0].status).toBe("canceled");

    const stale = randomUUID();
    const old = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await (await getTurso()).execute({
      sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, created_at, updated_at)
        VALUES (?, ?, ?, 0, 2300, 'eur', 'creating', ?, ?)`,
      args: [stale, orderId, dotId, old, old],
    });
    const resumed = await link(orderId);
    expect(resumed.status).toBe(201);
    expect(resumed.body.checkout.id).toBe(stale);
    expect(fake.createInputs.at(-1)!.idempotencyKey).toBe(`agent-checkout:${stale}`);
  });
});

describe("status, expiry and renewal", () => {
  it("shows an expired link and renews it with a new session", async () => {
    const orderId = await acceptedOrder(2600);
    const first = await link(orderId);
    fake.expireNow(await sessionOf(orderId));
    const refreshed = await link(orderId, "refresh");
    expect(refreshed.body.checkout).toMatchObject({ state: "expired", url: null });
    const renewed = await link(orderId);
    expect(renewed.status).toBe(201);
    expect(renewed.body.checkout.id).not.toBe(first.body.checkout.id);
    expect(fake.created).toBe(2);
  });

  it("replaces an open link that is about to expire after closing it in Stripe", async () => {
    const orderId = await acceptedOrder(2700);
    await link(orderId);
    const oldSession = await sessionOf(orderId);
    await (await getTurso()).execute({ sql: "UPDATE agent_checkout_sessions SET expires_at = ? WHERE order_id = ?", args: [new Date(Date.now() + 60_000).toISOString(), orderId] });
    const renewed = await link(orderId);
    expect(renewed.status).toBe(201);
    expect(fake.sessions.get(oldSession)!.status).toBe("expired");
    expect(Number((await rows("SELECT COUNT(*) AS n FROM agent_checkout_sessions WHERE order_id = ? AND status IN ('creating', 'open', 'processing')", [orderId]))[0].n)).toBe(1);
  });

  it("marks the link as shared once copied, so Vera sees it waiting for payment", async () => {
    const orderId = await acceptedOrder(2800);
    await link(orderId);
    expect((await link(orderId, "shared")).body.checkout.state).toBe("awaiting_payment");
    expect((await link(orderId, "shared")).status).toBe(200);
    expect((await rows("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = 'payment_link.shared'", [orderId]))[0].n).toBe(1);
  });

  it("confirms a test payment only from Stripe's own data, as simulated money that never reaches real income", async () => {
    const orderId = await acceptedOrder(4000);
    await link(orderId);
    const before = (await asDot(dot.me.GET)).body.metrics.collectedCents;
    fake.pay(await sessionOf(orderId));
    const refreshed = await link(orderId, "refresh");
    expect(refreshed.body.checkout.state).toBe("paid");
    expect(refreshed.body.order.paymentStatus).toBe("paid");
    const [payment] = await rows("SELECT * FROM agent_payments WHERE order_id = ?", [orderId]);
    expect(payment).toMatchObject({ provider: "simulated", simulated: 1, kind: "payment", status: "confirmed", amount_cents: 4000, confirmed_by: "stripe:sync" });
    expect(String(payment.provider_ref)).toMatch(/^stripe_test:pi_/);
    expect((await asDot(dot.me.GET)).body.metrics.collectedCents).toBe(before);
    const [activity] = await rows("SELECT actor, actor_id, source FROM agent_activity WHERE entity_id = ? AND action = 'payment.simulated'", [orderId]);
    expect(activity).toMatchObject({ actor: "system", actor_id: "stripe", source: "server" });
    // A second refresh, or Vera generating again, changes nothing.
    await link(orderId, "refresh");
    expect((await link(orderId)).body.code).toBe("already_paid");
    expect((await rows("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId]))[0].n).toBe(1);
  });

  it("counts a live Stripe payment as real income (production only)", async () => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_realKey123");
    vi.stubEnv("PUBLIC_SITE_URL", "https://discreativo.com");
    const orderId = await acceptedOrder(5000);
    const before = (await asDot(dot.me.GET)).body.metrics.collectedCents;
    expect((await link(orderId)).body.checkout.livemode).toBe(true);
    fake.pay(await sessionOf(orderId));
    await link(orderId, "refresh");
    const [payment] = await rows("SELECT provider, simulated, provider_ref FROM agent_payments WHERE order_id = ?", [orderId]);
    expect(payment).toMatchObject({ provider: "stripe", simulated: 0 });
    expect(String(payment.provider_ref)).toMatch(/^pi_/);
    expect((await asDot(dot.me.GET)).body.metrics.collectedCents).toBe(before + 5000);
  });
});

describe("coordination with Gabriel's manual payments", () => {
  // A manual payment needs a real order, and a real order only takes live links (D9): these run in live mode.
  const goLive = () => {
    for (const [key, value] of Object.entries({ STRIPE_SECRET_KEY: "sk_live_realKey123", STRIPE_MODE: "live", PUBLIC_SITE_URL: "https://discreativo.com" })) vi.stubEnv(key, value);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VERCEL_ENV", "production");
  };

  it("closes the open Stripe link before recording a manual payment", async () => {
    goLive();
    const orderId = await acceptedOrder(3100);
    await link(orderId);
    const session = await sessionOf(orderId);
    expect((await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).status).toBe(201);
    expect(fake.sessions.get(session)!.status).toBe("expired");
    expect((await rows("SELECT status FROM agent_checkout_sessions WHERE order_id = ?", [orderId]))[0].status).toBe("canceled");
    const [order] = (await asDot(dot.orders.GET)).body.orders.filter((row: { id: string }) => row.id === orderId);
    expect(order.checkout.state).toBe("paid");
  });

  it("refuses a manual payment while Stripe is processing one, writing nothing", async () => {
    goLive();
    const orderId = await acceptedOrder(3200);
    await link(orderId);
    fake.processing(await sessionOf(orderId));
    await link(orderId, "refresh");
    const before = await counts();
    expect(await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId })).toMatchObject({ status: 409, body: { code: "stripe_processing" } });
    expect(await counts()).toEqual(before);
  });

  it("keeps a single confirmed payment when the customer pays in Stripe at the same time Gabriel records it", async () => {
    goLive();
    const orderId = await acceptedOrder(3300);
    await link(orderId);
    fake.pay(await sessionOf(orderId));
    const manual = await asOwner(owner.payments.POST, "POST", { action: "confirm", id: randomUUID(), orderId });
    expect(manual).toMatchObject({ status: 409, body: { code: "already_paid" } });
    const payments = await rows("SELECT provider_ref FROM agent_payments WHERE order_id = ? AND kind = 'payment' AND status = 'confirmed'", [orderId]);
    expect(payments).toHaveLength(1);
    expect(String(payments[0].provider_ref)).toMatch(/^pi_/);
  });

  it("refuses to record by hand a refund of a Stripe payment", async () => {
    const orderId = await acceptedOrder(3400);
    await link(orderId);
    fake.pay(await sessionOf(orderId));
    await link(orderId, "refresh");
    expect((await asOwner(owner.payments.POST, "POST", { action: "refund", id: randomUUID(), orderId, amountCents: 100 })).body.code).toBe("refund_in_stripe");
  });

  it("shows Gabriel the Stripe references and fee of the order", async () => {
    const orderId = await acceptedOrder(3500);
    await link(orderId);
    fake.pay(await sessionOf(orderId));
    await link(orderId, "refresh");
    const response = await asOwner(owner.orders.GET);
    const order = response.body.orders.find((row: { id: string }) => row.id === orderId);
    expect(order.checkouts[0]).toMatchObject({ state: "paid", stripeSessionId: expect.stringMatching(/^cs_test_/), paymentIntentId: expect.stringMatching(/^pi_/), feeCents: Math.round(3500 * 0.015) + 25 });
  });
});
