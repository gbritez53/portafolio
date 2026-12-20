// Quote e-mail sending (S11) on the real handlers and in-memory libsql: simulated in Preview, disabled in production,
// approval guard, idempotency, duplicates and recoverable failures. Nothing is ever sent: providers here are fakes.
// Fictitious data only.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { call, inProduction, type Handler } from "@/lib/server/agents/test-helpers";
import type { QuoteEmailMessage, QuoteEmailProvider, QuoteEmailSelection } from "@/lib/server/agents/quote-email";

const OWNER = "owner-user";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("AGENTS_OWNER_USER_ID", OWNER);

// `override` replaces the provider selection (to exercise provider success and failure); every message handed to a
// provider is captured, so the tests can inspect the attachment without sending anything.
const flags = vi.hoisted(() => ({ override: null as unknown, captured: [] as unknown[], bypassPrecheck: false }));
vi.mock("@/lib/server/agents/quote-email", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/server/agents/quote-email")>();
  const capture = (provider: QuoteEmailProvider): QuoteEmailProvider => ({
    send: (message) => {
      flags.captured.push(message);
      return provider.send(message);
    },
  });
  return {
    ...original,
    selectQuoteEmailProvider: (...args: Parameters<typeof original.selectQuoteEmailProvider>) => {
      const selection = (flags.override as QuoteEmailSelection | null) ?? original.selectQuoteEmailProvider(...args);
      return selection.mode === "disabled" ? selection : { ...selection, provider: capture(selection.provider) };
    },
  };
});
vi.mock("@/lib/agents/quotes", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/agents/quotes")>();
  return {
    ...original,
    checkQuoteAction: (...args: Parameters<typeof original.checkQuoteAction>) => (flags.bypassPrecheck
      ? { ok: true, next: "sent" }
      : original.checkQuoteAction(...args)),
  };
});

const { getTurso } = await import("@/lib/turso");
const { ensureAgent } = await import("@/lib/server/agents/auth");
const opportunities = await import("@/pages/api/agent/opportunities");
const quotes = await import("@/pages/api/agent/quotes");
const quoteAction = await import("@/pages/api/agent/quote-action");
const quoteEmail = await import("@/pages/api/agent/quote-email");
const ownerQuotes = await import("@/pages/admin/api/user-vault/agents/quotes");
const email = await import("@/lib/server/agents/quote-email");
const { quoteSendState, SENDING_STALE_MS } = await import("@/lib/agents/quote-send-state");
const { ACTIVITY_ACTION_LABELS } = await import("@/types/agents");

let dot = "";
let other = "";

const rows = async (sql: string, args: Array<string | number> = []) => (await (await getTurso()).execute({ sql, args })).rows;
const sendRows = (quoteId: string) => rows("SELECT * FROM agent_quote_sends WHERE quote_id = ? ORDER BY created_at, rowid", [quoteId]);
const activity = (quoteId: string) => rows("SELECT action, source, result, summary FROM agent_activity WHERE entity_id = ? ORDER BY created_at, rowid", [quoteId]);

async function newQuote(unitCents = 4500, agentId = dot, opportunityFields: Record<string, unknown> = {}) {
  const opportunityId = randomUUID();
  expect((await call(opportunities.POST as Handler, { method: "POST", agentId, body: { id: opportunityId, clientAlias: "Nova Market", service: "Web", ...opportunityFields } })).status).toBe(201);
  const response = await call(quotes.POST as Handler, {
    method: "POST", agentId,
    body: { id: randomUUID(), opportunityId, items: [{ description: "Diseño de portada", quantity: 1, unitCents }], scope: "Portada.", deliveryDays: 3, revisionsIncluded: 1 },
  });
  expect(response.status).toBe(201);
  return response.body.quote as { id: string; version: number; revision: number; number: string; opportunityId: string; status: string };
}

const body = (quoteId: string, extra: Record<string, unknown> = {}) => ({
  quoteId, expectedVersion: 1, to: "cliente@example.com", message: "Hola, te envío el presupuesto que comentamos.", idempotencyKey: randomUUID(), ...extra,
});
const sendEmail = (input: unknown, agentId = dot) => call(quoteEmail.POST as Handler, { method: "POST", agentId, body: input });
const listSends = (query: string, agentId = dot) => call(quoteEmail.GET as Handler, { agentId, url: `http://localhost/api/agent/quote-email${query}` });

async function inPreview<T>(fn: () => Promise<T>): Promise<T> {
  vi.stubEnv("VERCEL_ENV", "preview");
  try {
    return await fn();
  } finally {
    vi.stubEnv("VERCEL_ENV", "");
  }
}

const okProvider = (id = "prov_123"): QuoteEmailSelection => ({ mode: "provider", name: "fake", provider: { send: async () => ({ ok: true, messageId: id }) } });
const failingProvider = (retryable = true): QuoteEmailSelection => ({
  mode: "provider", name: "fake", provider: { send: async () => ({ ok: false, error: "El proveedor no respondió.", retryable }) },
});

beforeAll(async () => {
  dot = await ensureAgent("dot", "Dot");
  other = await ensureAgent("otro", "Otro agente");
});

afterEach(() => {
  flags.override = null;
  flags.captured = [];
  flags.bypassPrecheck = false;
});

describe("simulated send (Preview and local)", () => {
  it("requires the version seen by the agent before freezing or sending a different quote", async () => {
    const quote = await newQuote();
    expect((await sendEmail(body(quote.id, { expectedVersion: quote.version + 1 }))).body.code).toBe("version_conflict");
    expect((await sendEmail(body(quote.id, { expectedVersion: undefined }))).status).toBe(400);
    expect(await rows("SELECT id FROM agent_quote_documents WHERE quote_id = ?", [quote.id])).toHaveLength(0);
    expect(await sendRows(quote.id)).toHaveLength(0);
    expect(flags.captured).toHaveLength(0);
  });

  it("blocks another attempt after a non-retryable failure", async () => {
    const quote = await newQuote();
    flags.override = failingProvider(false);
    expect((await sendEmail(body(quote.id))).status).toBe(502);
    expect((await sendEmail(body(quote.id))).body.code).toBe("email_review_required");
    expect(await sendRows(quote.id)).toHaveLength(1);
    expect(flags.captured).toHaveLength(1);
  });

  it("attaches the PDF of the revision, records a simulated send and marks the quote sent", async () => {
    const quote = await newQuote();
    const input = body(quote.id);
    const response = await inPreview(() => sendEmail(input));
    expect(response.status).toBe(200);
    expect(response.body.send).toMatchObject({ quoteId: quote.id, revision: 1, mode: "simulated", status: "simulated", provider: "simulated", recipient: "cliente@example.com", retryable: false, error: "" });
    expect(response.body.send.providerMessageId).toMatch(/^sim_/);
    expect(response.body.quote).toMatchObject({ id: quote.id, status: "sent" });
    expect(response.body.quote.sentAt).toBeTruthy();

    expect(flags.captured).toHaveLength(1);
    const message = flags.captured[0] as QuoteEmailMessage;
    expect(message.from).toBe(email.QUOTE_EMAIL_FROM);
    expect(message.from).toBe("Vera | Diseño Creativo <vera-discreativo@dotmail.com>");
    expect(message.to).toBe("cliente@example.com");
    expect(message.subject).toBe(`Presupuesto ${quote.number} · Diseño Creativo`);
    expect(message.text).toContain("Hola, te envío el presupuesto que comentamos.");
    expect(message.attachment.contentType).toBe("application/pdf");
    expect(message.attachment.filename).toBe(`presupuesto-${quote.number}-r1.pdf`);
    expect(Buffer.from(message.attachment.content.subarray(0, 5)).toString("latin1")).toBe("%PDF-");

    const [document] = await rows("SELECT id, revision FROM agent_quote_documents WHERE quote_id = ?", [quote.id]);
    expect(response.body.send.documentId).toBe(String(document.id));
    const [stored] = await sendRows(quote.id);
    expect(stored).toMatchObject({ status: "simulated", mode: "simulated", idempotency_key: input.idempotencyKey });

    const log = await activity(quote.id);
    const simulated = log.filter((row) => row.action === "quote.email_simulated");
    expect(simulated).toHaveLength(1);
    expect(simulated[0]).toMatchObject({ source: "server" });
    expect(String(simulated[0].summary)).toContain("Envío simulado: no se ha enviado ningún correo");
    expect(log.some((row) => row.action === "quote.sent")).toBe(false);
    const [opportunity] = await rows("SELECT status FROM agent_opportunities WHERE id = ?", [quote.opportunityId]);
    expect(opportunity.status).toBe("contacted");
  });

  it("local development is simulated too", async () => {
    const quote = await newQuote();
    const response = await sendEmail(body(quote.id));
    expect(response.status).toBe(200);
    expect(response.body.send.mode).toBe("simulated");
  });
});

describe("production", () => {
  it("real sending is disabled: 409 email_disabled and nothing is written", async () => {
    const quote = await newQuote();
    const response = await inProduction(() => sendEmail(body(quote.id)));
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: "email_disabled", error: "El envío real de correos está desactivado hasta que Gabriel lo configure." });
    expect(await sendRows(quote.id)).toHaveLength(0);
    expect((await activity(quote.id)).map((row) => row.action)).toEqual(["quote.created"]);
    expect((await rows("SELECT status, sent_at FROM agent_quotes WHERE id = ?", [quote.id]))[0]).toMatchObject({ status: "draft", sent_at: null });
    expect(await rows("SELECT id FROM agent_quote_documents WHERE quote_id = ?", [quote.id])).toHaveLength(0);
    expect(flags.captured).toHaveLength(0);
  });
});

describe("approval guard", () => {
  it("refuses an extension that takes the engagement to the limit without approval, writing nothing", async () => {
    const root = await newQuote(8900);
    expect((await call(quoteAction.POST as Handler, { method: "POST", agentId: dot, body: { id: root.id, expectedVersion: root.version, action: "send" } })).status).toBe(200);
    const extension = await newQuote(1500, dot, { parentOpportunityId: root.opportunityId });
    const response = await sendEmail(body(extension.id));
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("approval_required");
    expect(await sendRows(extension.id)).toHaveLength(0);
    expect(flags.captured).toHaveLength(0);
  });

  it("the atomic SQL guard refuses even if the pre-check is skipped (race): nothing is sent or written", async () => {
    const root = await newQuote(8900);
    expect((await call(quoteAction.POST as Handler, { method: "POST", agentId: dot, body: { id: root.id, expectedVersion: root.version, action: "send" } })).status).toBe(200);
    const extension = await newQuote(1500, dot, { parentOpportunityId: root.opportunityId });
    flags.bypassPrecheck = true;
    const response = await sendEmail(body(extension.id));
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("version_conflict");
    expect(await sendRows(extension.id)).toHaveLength(0);
    expect(await rows("SELECT id FROM agent_quote_documents WHERE quote_id = ?", [extension.id])).toHaveLength(0);
    expect(flags.captured).toHaveLength(0);
    expect((await rows("SELECT status FROM agent_quotes WHERE id = ?", [extension.id]))[0].status).toBe("draft");
  });
});

describe("duplicates and idempotency", () => {
  it("a replay of the same key returns the original result without a second send", async () => {
    const quote = await newQuote();
    const input = body(quote.id);
    const first = await sendEmail(input);
    const second = await sendEmail(input);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.send).toEqual(first.body.send);
    expect(second.body.quote.id).toBe(quote.id);
    expect(flags.captured).toHaveLength(1);
    expect(await sendRows(quote.id)).toHaveLength(1);
    expect((await activity(quote.id)).filter((row) => row.action === "quote.email_simulated")).toHaveLength(1);
  });

  it("a key already used for another quote is refused", async () => {
    const a = await newQuote();
    const b = await newQuote();
    const input = body(a.id);
    expect((await sendEmail(input)).status).toBe(200);
    const response = await sendEmail({ ...input, quoteId: b.id });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("idempotency_conflict");
    expect(await sendRows(b.id)).toHaveLength(0);
  });

  it("a revision already sent is refused with a new key", async () => {
    const quote = await newQuote();
    expect((await sendEmail(body(quote.id))).status).toBe(200);
    const response = await sendEmail(body(quote.id));
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("already_sent");
    expect(await sendRows(quote.id)).toHaveLength(1);
    expect(flags.captured).toHaveLength(1);
  });

  it("a quote recorded as sent manually cannot be e-mailed again", async () => {
    const quote = await newQuote();
    expect((await call(quoteAction.POST as Handler, { method: "POST", agentId: dot, body: { id: quote.id, expectedVersion: quote.version, action: "send" } })).status).toBe(200);
    const response = await sendEmail(body(quote.id));
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("invalid_state");
    expect(await sendRows(quote.id)).toHaveLength(0);
  });
});

describe("provider sends and failures", () => {
  it("a failure leaves a recoverable row, does not mark the quote sent, and a retry with a new key succeeds", async () => {
    const quote = await newQuote();
    flags.override = failingProvider();
    const failedInput = body(quote.id);
    const failed = await sendEmail(failedInput);
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ code: "email_failed", error: "El proveedor no respondió." });
    expect(failed.body.send).toMatchObject({ status: "failed", mode: "provider", retryable: true, error: "El proveedor no respondió." });
    expect((await rows("SELECT status, sent_at FROM agent_quotes WHERE id = ?", [quote.id]))[0]).toMatchObject({ status: "draft", sent_at: null });
    const failedLog = (await activity(quote.id)).filter((row) => row.action === "quote.email_failed");
    expect(failedLog).toHaveLength(1);
    expect(failedLog[0]).toMatchObject({ source: "server", result: "Error de envío" });

    // The same key replays the failure; it does not try again.
    const replay = await sendEmail(failedInput);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ replayed: true, send: { status: "failed" } });
    expect(flags.captured).toHaveLength(1);

    flags.override = okProvider("prov_abc");
    const retried = await sendEmail(body(quote.id));
    expect(retried.status).toBe(200);
    expect(retried.body.send).toMatchObject({ status: "sent", mode: "provider", provider: "fake", providerMessageId: "prov_abc" });
    expect(retried.body.quote.status).toBe("sent");
    const log = await activity(quote.id);
    expect(log.filter((row) => row.action === "quote.email_sent")).toHaveLength(1);
    expect(log.some((row) => row.action === "quote.sent" || row.action === "quote.email_simulated")).toBe(false);
    expect((await sendRows(quote.id)).map((row) => row.status)).toEqual(["failed", "sent"]);

    const listed = await listSends(`?quoteId=${quote.id}`);
    expect(listed.status).toBe(200);
    expect(quoteSendState(retried.body.quote, listed.body.sends)?.state).toBe("provider_sent");
  });

  it("a provider that throws is a retryable failure", async () => {
    const quote = await newQuote();
    flags.override = { mode: "provider", name: "fake", provider: { send: async () => { throw new Error("socket hang up"); } } };
    const response = await sendEmail(body(quote.id));
    expect(response.status).toBe(502);
    expect(response.body.send).toMatchObject({ status: "failed", retryable: true });
    expect(response.body.error).not.toContain("socket");
  });

  it("a stale `sending` row is treated as a retryable failure; a fresh one blocks a parallel attempt", async () => {
    const quote = await newQuote();
    const insert = async (updatedAt: string) => {
      const id = randomUUID();
      await rows(
        `INSERT INTO agent_quote_sends (id, quote_id, agent_id, revision, document_id, mode, status, recipient, subject, message, provider,
          provider_message_id, error, retryable, idempotency_key, created_at, updated_at)
         VALUES (?, ?, ?, 1, '', 'simulated', 'sending', 'cliente@example.com', 's', 'm', 'simulated', '', '', 0, ?, ?, ?)`,
        [id, quote.id, dot, randomUUID(), updatedAt, updatedAt],
      );
      return id;
    };
    const stale = await insert(new Date().toISOString());
    const blocked = await sendEmail(body(quote.id));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("send_in_progress");
    expect(flags.captured).toHaveLength(0);

    // Let the same attempt time out without recording a definitive provider failure.
    await rows("UPDATE agent_quote_sends SET updated_at = ? WHERE id = ?", [new Date(Date.now() - SENDING_STALE_MS - 1000).toISOString(), stale]);
    const response = await sendEmail(body(quote.id));
    expect(response.status).toBe(200);
    const stored = await sendRows(quote.id);
    expect(stored.filter((row) => row.status === "simulated")).toHaveLength(1);
    const [retired] = stored.filter((row) => row.id === stale);
    expect(retired).toMatchObject({ status: "failed", retryable: 1 });
    expect(String(retired.error)).toContain("interrumpió");
  });
});

describe("ownership and validation", () => {
  it("another agent's quote is 404 and nothing is written", async () => {
    const quote = await newQuote(4500, other);
    const response = await sendEmail(body(quote.id), dot);
    expect(response.status).toBe(404);
    expect(await sendRows(quote.id)).toHaveLength(0);
    expect((await listSends(`?quoteId=${quote.id}`, dot)).status).toBe(404);
  });

  it("validates the recipient, the message and the idempotency key", async () => {
    const quote = await newQuote();
    expect((await sendEmail(body(quote.id, { to: "no-es-un-correo" }))).status).toBe(400);
    expect((await sendEmail(body(quote.id, { to: "a@b" }))).status).toBe(400);
    expect((await sendEmail(body(quote.id, { message: "x".repeat(1201) }))).status).toBe(400);
    expect((await sendEmail(body(quote.id, { message: "" }))).status).toBe(400);
    expect((await sendEmail(body(quote.id, { idempotencyKey: "clave" }))).status).toBe(400);
    expect((await sendEmail(body("no-uuid"))).status).toBe(400);
    expect((await call(quoteEmail.POST as Handler, { method: "POST", body: body(quote.id) })).status).toBe(401);
    expect(await sendRows(quote.id)).toHaveLength(0);
  });

  it("the agent lists only its own sends and the owner sees them in the quote payload", async () => {
    const quote = await newQuote();
    expect((await sendEmail(body(quote.id))).status).toBe(200);
    const mine = await listSends("");
    expect(mine.status).toBe(200);
    expect(mine.body.sends.some((send: { quoteId: string }) => send.quoteId === quote.id)).toBe(true);
    expect((await listSends("", other)).body.sends.some((send: { quoteId: string }) => send.quoteId === quote.id)).toBe(false);

    const owner = await call(ownerQuotes.GET as Handler, { userId: OWNER, url: "http://localhost/admin/api/user-vault/agents/quotes" });
    const ownerQuote = owner.body.quotes.find((row: { id: string }) => row.id === quote.id);
    expect(ownerQuote.sends).toHaveLength(1);
    expect(ownerQuote.sends[0]).toMatchObject({ status: "simulated", mode: "simulated" });
    expect(ownerQuote.sends[0]).not.toHaveProperty("idempotencyKey");
  });
});

describe("manual record unchanged", () => {
  it("action send still logs `quote.sent` declared by the agent, with no send row", async () => {
    const quote = await newQuote();
    const response = await call(quoteAction.POST as Handler, { method: "POST", agentId: dot, body: { id: quote.id, expectedVersion: quote.version, action: "send", channel: "WhatsApp" } });
    expect(response.status).toBe(200);
    const log = await activity(quote.id);
    expect(log.filter((row) => row.action === "quote.sent")).toEqual([expect.objectContaining({ source: "agent" })]);
    expect(await sendRows(quote.id)).toHaveLength(0);
    expect(quoteSendState(response.body.quote, [])?.state).toBe("manual");
  });

  it("activity labels distinguish manual, simulated, provider and failed sends", () => {
    const labels = ["quote.sent", "quote.email_simulated", "quote.email_sent", "quote.email_failed"].map((action) => ACTIVITY_ACTION_LABELS[action]);
    expect(labels.every(Boolean)).toBe(true);
    expect(new Set(labels).size).toBe(4);
  });
});

describe("provider selection", () => {
  const env = (name: "production" | "preview" | "development" | "unknown") => ({ name, liveAllowed: name === "production", sandboxOrders: name !== "production" && name !== "unknown" });

  it("anything that is not verified production is simulated or disabled, never real", () => {
    expect(email.selectQuoteEmailProvider(env("preview"), { QUOTE_EMAIL_ENABLED: "true", QUOTE_EMAIL_PROVIDER: "resend", QUOTE_EMAIL_API_KEY: "x" }).mode).toBe("simulated");
    expect(email.selectQuoteEmailProvider(env("development"), {}).mode).toBe("simulated");
    expect(email.selectQuoteEmailProvider(env("unknown"), {})).toMatchObject({ mode: "disabled", reason: "environment_unverified" });
  });

  it("production stays disabled until enabled and a provider adapter is configured", () => {
    expect(email.selectQuoteEmailProvider(env("production"), {})).toMatchObject({ mode: "disabled", reason: "not_enabled" });
    expect(email.selectQuoteEmailProvider(env("production"), { QUOTE_EMAIL_ENABLED: "true" })).toMatchObject({ mode: "disabled", reason: "not_configured" });
    expect(email.selectQuoteEmailProvider(env("production"), { QUOTE_EMAIL_ENABLED: "true", QUOTE_EMAIL_PROVIDER: "resend", QUOTE_EMAIL_API_KEY: "x" })).toMatchObject({ mode: "disabled", reason: "not_configured" });
  });

  it("the simulated provider never sends and returns a deterministic id", async () => {
    const message: QuoteEmailMessage = {
      from: email.QUOTE_EMAIL_FROM, to: "cliente@example.com", subject: "s", text: "t", idempotencyKey: "k",
      attachment: { filename: "p.pdf", content: new Uint8Array([1, 2, 3]), contentType: "application/pdf" },
    };
    const first = await email.simulatedProvider.send(message);
    const second = await email.simulatedProvider.send(message);
    expect(first).toEqual(second);
    expect(first.ok && first.messageId).toMatch(/^sim_[0-9a-f]{24}$/);
  });

  it("the integrations panel reports e-mail as simulated in Preview and disabled in production, with no secrets", () => {
    const preview = email.emailIntegration(env("preview"), {});
    expect(preview).toMatchObject({ id: "email", statusLabel: "Simulado (Preview)" });
    const production = email.emailIntegration(env("production"), { QUOTE_EMAIL_API_KEY: "secret-value" });
    expect(production).toMatchObject({ id: "email", status: "disabled", statusLabel: "Desactivado en producción hasta configurar" });
    expect(JSON.stringify(production)).not.toContain("secret-value");
    expect(production.description).toContain("QUOTE_EMAIL_ENABLED");
  });
});
