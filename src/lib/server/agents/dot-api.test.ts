// API de Dot de extremo a extremo sobre libsql en memoria: propiedad, umbral de aprobacion, idempotencia,
// concurrencia, pedidos, entregas e inmutabilidad del historial. Datos exclusivamente ficticios.
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { call } from "@/lib/server/agents/test-helpers";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");
const orders = await import("@/pages/api/agent/orders");
const deliverables = await import("@/pages/api/agent/deliverables");
const deliveries = await import("@/pages/api/agent/deliveries");
const interventions = await import("@/pages/api/agent/interventions");
const activity = await import("@/pages/api/agent/activity");
const me = await import("@/pages/api/agent/me");

let dot = "";
let other = "";

async function rows(sql: string, args: Array<string | number> = []) {
  const database = await getTurso();
  return (await database.execute({ sql, args })).rows;
}
const one = async (sql: string, args: Array<string | number> = []) => (await rows(sql, args))[0];
const activityCount = (entityId: string, action: string) =>
  one("SELECT COUNT(*) AS n FROM agent_activity WHERE entity_id = ? AND action = ?", [entityId, action]).then((row) => Number(row?.n));

const post = (handler: unknown, agentId: string, body: unknown) => call(handler as never, { method: "POST", agentId, body });
const patch = (handler: unknown, agentId: string, body: unknown) => call(handler as never, { method: "PATCH", agentId, body });

async function newOpportunity(agentId = dot, extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  const response = await post(opportunities.POST, agentId, { id, clientAlias: "Clara", service: "Convertir catálogo PDF de 80 productos en Excel", ...extra });
  expect(response.status).toBe(201);
  return id;
}

const content = (unitCents: number, extra: Record<string, unknown> = {}) => ({
  items: [{ description: "Conversión de catálogo PDF (80 productos) a Excel", quantity: 1, unitCents }],
  discountCents: 0, scope: "Extraer los 80 productos del PDF a una hoja Excel", deliveryDays: 2, revisionsIncluded: 1, ...extra,
});

async function newQuote(unitCents: number, opportunityId?: string, agentId = dot) {
  const id = randomUUID();
  const response = await post(quotes.POST, agentId, { id, opportunityId: opportunityId ?? await newOpportunity(agentId), ...content(unitCents) });
  expect(response.status).toBe(201);
  return response.body.quote as { id: string; version: number; opportunityId: string; approvalRequired: boolean; status: string };
}

const act = (quote: { id: string; version: number }, action: string, extra: Record<string, unknown> = {}, agentId = dot) =>
  post(quoteAction.POST, agentId, { id: quote.id, expectedVersion: quote.version, action, ...extra });

/** Lo que hara la API del propietario (T2): registrar una decision sobre la revision actual. */
async function ownerDecides(quoteId: string, decision: "approved" | "rejected" | "changes_requested") {
  const database = await getTurso();
  const quote = await one("SELECT agent_id, revision FROM agent_quotes WHERE id = ?", [quoteId]);
  await database.batch([
    { sql: "INSERT INTO agent_quote_approvals (id, quote_id, agent_id, revision, decision, decided_by, created_at) VALUES (?, ?, ?, ?, ?, 'owner-user', ?)", args: [randomUUID(), quoteId, String(quote!.agent_id), Number(quote!.revision), decision, new Date().toISOString()] },
    { sql: "UPDATE agent_quotes SET status = ?, version = version + 1 WHERE id = ?", args: [decision, quoteId] },
  ], "write");
  return (await call(quotes.GET as never, { agentId: String(quote!.agent_id) })).body.quotes.find((row: { id: string }) => row.id === quoteId);
}

beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
  other = await ensureAgent("otro", "Otro agente");
});

describe("opportunities", () => {
  it("creates idempotently: a retry with the same id returns the row without duplicating it or its activity", async () => {
    const id = randomUUID();
    const body = { id, clientAlias: "Clara", channel: "Formulario web", url: "https://example.com/clara", estimatedCents: 2500, totalCents: 1 };
    const first = await post(opportunities.POST, dot, body);
    const retry = await post(opportunities.POST, dot, body);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(first.body.opportunity).toMatchObject({ id, agentId: dot, status: "detected", estimatedCents: 2500, version: 1 });
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_opportunities WHERE id = ?", [id]))?.n)).toBe(1);
    expect(await activityCount(id, "opportunity.created")).toBe(1);
  });

  it("agent B cannot read, take over or modify agent A rows", async () => {
    const id = await newOpportunity(dot);
    expect((await call(opportunities.GET as never, { agentId: other })).body.opportunities).toEqual([]);
    expect(await post(opportunities.POST, other, { id, clientAlias: "Robo" })).toMatchObject({ status: 409, body: { code: "id_conflict" } });
    expect((await patch(opportunities.PATCH, other, { id, expectedVersion: 1, notes: "ajeno" })).status).toBe(404);
    expect(await one("SELECT agent_id, client_alias, notes, version FROM agent_opportunities WHERE id = ?", [id])).toMatchObject({ agent_id: dot, client_alias: "Clara", notes: "", version: 1 });
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_activity WHERE agent_id = ?", [other]))?.n)).toBe(1); // only its own agent.created
  });

  it("a stale expectedVersion gets 409 and leaves the row unchanged", async () => {
    const id = await newOpportunity();
    expect((await patch(opportunities.PATCH, dot, { id, expectedVersion: 1, status: "analyzed" })).body.opportunity).toMatchObject({ status: "analyzed", version: 2 });
    expect(await patch(opportunities.PATCH, dot, { id, expectedVersion: 1, status: "discarded" })).toMatchObject({ status: 409, body: { code: "version_conflict" } });
    expect(await one("SELECT status, version FROM agent_opportunities WHERE id = ?", [id])).toMatchObject({ status: "analyzed", version: 2 });
    expect(await activityCount(id, "opportunity.updated")).toBe(1);
  });

  it("the agent cannot mark an opportunity as converted by itself", async () => {
    const id = await newOpportunity();
    expect((await patch(opportunities.PATCH, dot, { id, expectedVersion: 1, status: "converted" })).status).toBe(400);
    expect((await post(opportunities.POST, dot, { id: randomUUID(), clientAlias: "X", status: "converted" })).status).toBe(400);
  });
});

describe("approval threshold enforced by the server", () => {
  it("99,99 € can be sent without approval", async () => {
    const quote = await newQuote(9999);
    expect(quote.approvalRequired).toBe(false);
    expect(await act(quote, "send", { channel: "Correo" })).toMatchObject({ status: 200, body: { quote: { status: "sent" } } });
  });

  it("100 € is blocked until approval and the rejected command changes nothing", async () => {
    const quote = await newQuote(10000);
    expect(quote.approvalRequired).toBe(true);
    const sent = await act(quote, "send");
    expect(sent).toMatchObject({ status: 409, body: { code: "approval_required" } });
    expect(await act(quote, "accept", { evidence: "Correo del cliente" })).toMatchObject({ status: 409 });
    expect(await one("SELECT status, version, sent_at FROM agent_quotes WHERE id = ?", [quote.id])).toMatchObject({ status: "draft", version: 1, sent_at: null });
    expect(await activityCount(quote.id, "quote.sent")).toBe(0);
  });

  it("150 € waits for approval and can be sent once Gabriel approves", async () => {
    const quote = await newQuote(15000);
    const requested = await act(quote, "request_approval", { note: "Cliente con prisa" });
    expect(requested.body.quote).toMatchObject({ status: "pending_approval", approvalState: "pending" });
    expect(await act(requested.body.quote, "send")).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    const approved = await ownerDecides(quote.id, "approved");
    expect(approved).toMatchObject({ status: "approved", approvalState: "approved" });
    expect(await act(approved, "send")).toMatchObject({ status: 200, body: { quote: { status: "sent" } } });
  });

  it("a rejected quote is final and no longer counts toward the job total", async () => {
    const quote = await newQuote(15000);
    const pending = (await act(quote, "request_approval")).body.quote;
    const rejected = await ownerDecides(quote.id, "rejected");
    expect(rejected).toMatchObject({ status: "rejected", approvalState: "rejected" });
    expect(await act(rejected, "send")).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    expect(await patch(quotes.PATCH, dot, { id: quote.id, expectedVersion: rejected.version, ...content(9000) })).toMatchObject({ status: 409, body: { code: "invalid_state" } });
    expect(pending.status).toBe("pending_approval");
    const replacement = await newQuote(6000, quote.opportunityId);
    expect(replacement.approvalRequired).toBe(false);
  });

  it("an amount change after approval voids the approval and blocks sending again", async () => {
    const quote = await newQuote(15000);
    await act(quote, "request_approval");
    const approved = await ownerDecides(quote.id, "approved");
    const changed = await patch(quotes.PATCH, dot, { id: quote.id, expectedVersion: approved.version, ...content(16000) });
    expect(changed.body.quote).toMatchObject({ status: "draft", revision: 2, totalCents: 16000, approvalState: "required" });
    expect(await act(changed.body.quote, "send")).toMatchObject({ status: 409, body: { code: "approval_required" } });
    expect(await activityCount(quote.id, "quote.updated")).toBe(1);
  });

  it("a discount after approval voids it too; only a total under the threshold can go without approval", async () => {
    const quote = await newQuote(15000);
    await act(quote, "request_approval");
    const approved = await ownerDecides(quote.id, "approved");
    const discounted = (await patch(quotes.PATCH, dot, { id: quote.id, expectedVersion: approved.version, ...content(15000, { discountCents: 2000 }) })).body.quote;
    expect(discounted).toMatchObject({ status: "draft", revision: 2, totalCents: 13000, approvalState: "required" });
    expect(await act(discounted, "send")).toMatchObject({ status: 409, body: { code: "approval_required" } });
    const cheaper = (await patch(quotes.PATCH, dot, { id: quote.id, expectedVersion: discounted.version, ...content(15000, { discountCents: 6000 }) })).body.quote;
    expect(cheaper).toMatchObject({ totalCents: 9000, approvalRequired: false });
    expect((await act(cheaper, "send")).status).toBe(200);
  });

  it("an extension of the same job crossing the threshold needs approval", async () => {
    const first = await newQuote(6000);
    const sent = (await act(first, "send")).body.quote;
    expect((await act(sent, "accept", { evidence: "El cliente aceptó por correo" })).body.quote.status).toBe("accepted");
    const extension = await newQuote(5000, first.opportunityId);
    expect(extension.approvalRequired).toBe(true);
    expect(await act(extension, "send")).toMatchObject({ status: 409, body: { code: "approval_required" } });
  });

  it("never trusts a client-sent total", async () => {
    const id = randomUUID();
    const response = await post(quotes.POST, dot, { id, opportunityId: await newOpportunity(), ...content(15000), totalCents: 100, subtotalCents: 100 });
    expect(response.body.quote).toMatchObject({ totalCents: 15000, approvalRequired: true });
  });

  it("there is no way for the agent to approve its own quote", async () => {
    const quote = await newQuote(15000);
    const pending = (await act(quote, "request_approval")).body.quote;
    for (const action of ["approve", "approved"]) {
      expect((await act(pending, action)).status).toBe(400);
    }
    expect(await one("SELECT status FROM agent_quotes WHERE id = ?", [quote.id])).toMatchObject({ status: "pending_approval" });
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_quote_approvals WHERE quote_id = ?", [quote.id]))?.n)).toBe(0);
  });

  it("agent B cannot act on agent A quotes", async () => {
    const quote = await newQuote(2500);
    expect((await act(quote, "send", {}, other)).status).toBe(404);
    expect((await call(quotes.GET as never, { agentId: other })).body.quotes).toEqual([]);
    expect((await post(quotes.POST, other, { id: randomUUID(), opportunityId: quote.opportunityId, ...content(100) })).status).toBe(404);
    expect(await one("SELECT status FROM agent_quotes WHERE id = ?", [quote.id])).toMatchObject({ status: "draft" });
  });
});

describe("orders, payment and delivery (Clara scenario)", () => {
  let orderId = "";
  let quoteId = "";

  it("records Clara's 25 € quote, its acceptance with evidence and the order", async () => {
    const opportunityId = await newOpportunity(dot, { channel: "Formulario web" });
    const quote = await newQuote(2500, opportunityId);
    quoteId = quote.id;
    expect(quote.approvalRequired).toBe(false);
    const sent = (await act(quote, "send", { channel: "Correo" })).body.quote;
    expect(await one("SELECT status FROM agent_opportunities WHERE id = ?", [opportunityId])).toMatchObject({ status: "contacted" });
    const accepted = await act(sent, "accept", { evidence: "Clara respondió «adelante» (ficticio)", evidenceUrl: "https://example.com/evidencia" });
    expect(accepted.body.quote).toMatchObject({ status: "accepted", acceptanceEvidence: "Clara respondió «adelante» (ficticio)" });
    expect(await one("SELECT status FROM agent_opportunities WHERE id = ?", [opportunityId])).toMatchObject({ status: "converted" });
    expect(await one("SELECT source, evidence_url FROM agent_activity WHERE entity_id = ? AND action = 'quote.accepted'", [quote.id])).toMatchObject({ source: "agent", evidence_url: "https://example.com/evidencia" });

    orderId = randomUUID();
    const created = await post(orders.POST, dot, { id: orderId, quoteId: quote.id, amountCents: 1 });
    expect(created.status).toBe(201);
    expect(created.body.order).toMatchObject({ amountCents: 2500, clientName: "Clara", paymentStatus: "unpaid", workStatus: "pending" });
    expect((await post(orders.POST, dot, { id: orderId, quoteId: quote.id })).status).toBe(200);
    expect(await post(orders.POST, dot, { id: randomUUID(), quoteId: quote.id })).toMatchObject({ status: 409, body: { code: "order_exists" } });
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_orders WHERE quote_id = ?", [quote.id]))?.n)).toBe(1);
  });

  it("refuses an order from a quote that is not accepted", async () => {
    const quote = await newQuote(2500);
    expect(await post(orders.POST, dot, { id: randomUUID(), quoteId: quote.id })).toMatchObject({ status: 409, body: { code: "quote_not_accepted" } });
  });

  it("blocks delivery before payment and leaves the order unchanged", async () => {
    const response = await post(deliveries.POST, dot, { orderId, expectedVersion: 1 });
    expect(response).toMatchObject({ status: 409, body: { code: "payment_required" } });
    expect(await one("SELECT work_status, version, delivered_at FROM agent_orders WHERE id = ?", [orderId])).toMatchObject({ work_status: "pending", version: 1, delivered_at: null });
    expect(await activityCount(orderId, "order.delivered")).toBe(0);
  });

  it("records progress and a deliverable reference", async () => {
    const progress = await patch(orders.PATCH, dot, { id: orderId, expectedVersion: 1, workStatus: "in_progress", progressPercent: 60, progressNote: "40 de 80 productos" });
    expect(progress.body.order).toMatchObject({ workStatus: "in_progress", progressPercent: 60, version: 2 });
    const deliverableId = randomUUID();
    const added = await post(deliverables.POST, dot, { id: deliverableId, orderId, name: "catalogo.xlsx", reference: "https://example.com/catalogo.xlsx" });
    expect(added.status).toBe(201);
    expect((await post(deliverables.POST, dot, { id: deliverableId, orderId, name: "catalogo.xlsx", reference: "https://example.com/catalogo.xlsx" })).status).toBe(200);
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_deliveries WHERE order_id = ?", [orderId]))?.n)).toBe(1);
    expect((await post(deliverables.POST, other, { id: randomUUID(), orderId, name: "x", reference: "y" })).status).toBe(404);
  });

  it("the schema allows one confirmed payment per order and keeps simulated payments flagged", async () => {
    const database = await getTurso();
    const insert = (id: string, provider: string, ref: string, simulated: number) => database.execute({
      sql: `INSERT INTO agent_payments (id, order_id, agent_id, provider, provider_ref, kind, amount_cents, status, simulated, confirmed_at, created_at)
        VALUES (?, ?, ?, ?, ?, 'payment', 2500, 'confirmed', ?, ?, ?)`,
      args: [id, orderId, dot, provider, ref, simulated, new Date().toISOString(), new Date().toISOString()],
    });
    await expect(insert(randomUUID(), "manual", "sim-1", 1)).rejects.toThrow();
    await insert(randomUUID(), "simulated", "sim-1", 1);
    await expect(insert(randomUUID(), "simulated", "sim-1", 1)).rejects.toThrow();
    await expect(insert(randomUUID(), "manual", "manual-2", 0)).rejects.toThrow();
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_payments WHERE order_id = ?", [orderId]))?.n)).toBe(1);
  });

  it("delivers once paid; the simulated payment never counts as real income", async () => {
    const [order] = (await call(orders.GET as never, { agentId: dot })).body.orders.filter((row: { id: string }) => row.id === orderId);
    expect(order).toMatchObject({ paymentStatus: "paid", paymentSimulated: true });
    expect((await post(deliveries.POST, other, { orderId, expectedVersion: order.version })).status).toBe(404);
    const delivered = await post(deliveries.POST, dot, { orderId, expectedVersion: order.version, note: "Enviado a Clara (ficticio)" });
    expect(delivered.body.order).toMatchObject({ workStatus: "delivered", progressPercent: 100 });
    expect(await one("SELECT source, evidence_text FROM agent_activity WHERE entity_id = ? AND action = 'order.delivered'", [orderId])).toMatchObject({ source: "agent", evidence_text: "Cobro de prueba (no es un ingreso real), verificado por el servidor." });

    const mission = (await call(me.GET as never, { agentId: dot })).body;
    expect(mission.metrics).toMatchObject({ collectedCents: 0, progressPercent: 0, simulated: { collectedCents: 2500, payments: 1 }, taxBaseCents: null, vatCents: null });
    // A test order (D9) never counts as pending real income nor as a delivered job.
    expect(mission.metrics).toMatchObject({ pendingIncomeCents: 0, jobsDelivered: 0 });
    expect(quoteId).not.toBe("");
  });
});

describe("interventions and activity", () => {
  it("creates an intervention only about the agent's own records", async () => {
    const opportunityId = await newOpportunity(dot);
    const id = randomUUID();
    expect((await post(interventions.POST, dot, { id, message: "¿Puedo ofrecer 10 € de descuento?", entityType: "opportunity", entityId: opportunityId })).status).toBe(201);
    expect((await post(interventions.POST, dot, { id, message: "¿Puedo ofrecer 10 € de descuento?" })).status).toBe(200);
    expect((await post(interventions.POST, other, { id: randomUUID(), message: "x", entityType: "opportunity", entityId: opportunityId })).status).toBe(404);
    expect((await call(interventions.GET as never, { agentId: other })).body.interventions).toEqual([]);
  });

  it("returns only the agent's own activity, marking agent-reported vs server-verified events", async () => {
    const own = (await call(activity.GET as never, { agentId: dot, url: "http://localhost/api/agent/activity?limit=500" })).body.activity as Array<{ agentId: string; source: string; actorId?: string }>;
    expect(own.length).toBeGreaterThan(10);
    expect(own.every((row) => row.agentId === dot)).toBe(true);
    expect(new Set(own.map((row) => row.source))).toEqual(new Set(["agent", "server"]));
    expect(own.some((row) => "actorId" in row)).toBe(false);
  });

  it("the activity log cannot be modified or deleted, not even directly in the database", async () => {
    const database = await getTurso();
    const before = Number((await one("SELECT COUNT(*) AS n FROM agent_activity"))?.n);
    await expect(database.execute("UPDATE agent_activity SET result = 'falso'")).rejects.toThrow(/append-only/);
    await expect(database.execute("DELETE FROM agent_activity")).rejects.toThrow(/append-only/);
    expect(Number((await one("SELECT COUNT(*) AS n FROM agent_activity"))?.n)).toBe(before);
  });
});

describe("agent API surface", () => {
  const directory = fileURLToPath(new URL("../../../pages/api/agent/", import.meta.url));

  it("has no route to approve, confirm payments, change settings or edit activity", async () => {
    const files = readdirSync(directory, { recursive: true }).map(String);
    // payment-links.ts is the only allowed name match: it creates Stripe links and can never confirm or refund (pinned below).
    expect(files.filter((file) => /approv|payment|setting|threshold|goal|config/i.test(file) && file !== "payment-links.ts")).toEqual([]);
    const links = await import(/* @vite-ignore */ `${directory}payment-links.ts`);
    expect(Object.keys(links).filter((key) => /^(GET|POST|PUT|PATCH|DELETE|ALL)$/.test(key))).toEqual(["POST"]);
    for (const action of ["confirm", "refund", "approve", "amount"]) {
      expect((await call(links.POST, { method: "POST", agentId: dot, body: { action, orderId: "00000000-0000-4000-8000-000000000000" } })).status, action).toBe(400);
    }
    expect(Object.keys(activity).filter((key) => /^(POST|PUT|PATCH|DELETE|ALL)$/.test(key))).toEqual([]);
    for (const file of files.filter((name) => name.endsWith(".ts"))) {
      const module = await import(/* @vite-ignore */ `${directory}${file}`);
      expect(module.prerender, file).toBe(false);
    }
  });
});

describe("activity client context and commercial alias", () => {
  it("lists activity with the client of its entity, without changing the stored row", async () => {
    const id = await newOpportunity(dot, { clientAlias: "Nova Market" });
    const list = (await call(activity.GET as never, { agentId: dot, url: "http://localhost/api/agent/activity?limit=500" })).body.activity as Array<{ entityId: string; clientName?: string }>;
    expect(list.find((row) => row.entityId === id)?.clientName).toBe("Nova Market");
    const stored = await one("SELECT * FROM agent_activity WHERE entity_id = ?", [id]);
    expect(stored && "client_name" in stored).toBe(false);
  });

  it("returns the commercial alias in /me while the handle stays the internal identity", async () => {
    await rows("UPDATE agents SET commercial_name = 'Vera' WHERE id = ?", [dot]);
    const body = (await call(me.GET as never, { agentId: dot })).body as { agent: { handle: string; displayName: string; commercialName: string; label: string } };
    expect(body.agent).toMatchObject({ handle: "dot", displayName: "Dot", commercialName: "Vera", label: "Vera" });
    await rows("UPDATE agents SET commercial_name = '' WHERE id = ?", [dot]);
    expect(((await call(me.GET as never, { agentId: dot })).body as { agent: { label: string } }).agent.label).toBe("Dot");
  });
});
