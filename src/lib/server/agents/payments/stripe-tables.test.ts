import { describe, expect, it, vi } from "vitest";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
const { getTurso } = await import("@/lib/turso");

describe("Stripe tables", () => {
  it("are created next to the existing agent tables without touching agent_payments", async () => {
    const database = await getTurso();
    const tables = await database.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agent_checkout_sessions', 'agent_stripe_events', 'agent_integration_checks', 'agent_payments')");
    expect(tables.rows.map((row) => String(row.name)).sort()).toEqual(["agent_checkout_sessions", "agent_integration_checks", "agent_payments", "agent_stripe_events"]);
    const paymentColumns = await database.execute("PRAGMA table_info(agent_payments)");
    expect(paymentColumns.rows.map((row) => String(row.name))).toEqual([
      "id", "order_id", "agent_id", "provider", "provider_ref", "kind", "amount_cents", "commission_cents", "status", "simulated", "note", "confirmed_by", "confirmed_at", "created_at",
    ]);
  });

  it("allow only one active checkout session per order, and any number of finished ones", async () => {
    const database = await getTurso();
    await database.execute("PRAGMA foreign_keys = OFF");
    const insert = (id: string, status: string) => database.execute({
      sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, created_at, updated_at)
        VALUES (?, 'order-1', 'agent-1', 0, 5000, 'eur', ?, '2026-12-19T10:00:00Z', '2026-12-19T10:00:00Z') ON CONFLICT DO NOTHING`,
      args: [id, status],
    });
    expect((await insert("a", "expired")).rowsAffected).toBe(1);
    expect((await insert("b", "failed")).rowsAffected).toBe(1);
    expect((await insert("c", "open")).rowsAffected).toBe(1);
    expect((await insert("d", "creating")).rowsAffected).toBe(0);
    expect((await insert("e", "processing")).rowsAffected).toBe(0);
    await expect(database.execute({
      sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, created_at, updated_at)
        VALUES ('f', 'order-2', 'agent-1', 0, 5000, 'usd', 'open', 'x', 'x')`,
      args: [],
    })).rejects.toThrow();
  });
});
