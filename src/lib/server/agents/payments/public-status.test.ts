import { describe, expect, it, vi } from "vitest";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
const { getTurso } = await import("@/lib/turso");
const { publicPaymentStatus } = await import("@/lib/server/agents/payments/public-status");

async function insert(id: string, sessionId: string, status: string) {
  const database = await getTurso();
  await database.execute("PRAGMA foreign_keys = OFF");
  await database.execute({
    sql: `INSERT INTO agent_checkout_sessions (id, order_id, agent_id, livemode, amount_cents, currency, status, stripe_session_id, created_at, updated_at)
      VALUES (?, ?, 'agent-1', 0, 5000, 'eur', ?, ?, 'x', 'x')`,
    args: [id, `order-${id}`, status, sessionId],
  });
}

const snapshot = async () => JSON.stringify((await (await getTurso()).execute("SELECT * FROM agent_checkout_sessions ORDER BY id")).rows);

describe("publicPaymentStatus (success page)", () => {
  it("says confirmed only when Stripe's confirmation is already recorded, pending otherwise", async () => {
    await insert("a", "cs_test_paid1", "paid");
    await insert("b", "cs_test_open1", "open");
    await insert("c", "cs_test_proc1", "processing");
    await insert("d", "cs_test_review1", "needs_review");
    expect(await publicPaymentStatus("cs_test_paid1")).toBe("confirmed");
    expect(await publicPaymentStatus("cs_test_open1")).toBe("pending");
    expect(await publicPaymentStatus("cs_test_proc1")).toBe("pending");
    expect(await publicPaymentStatus("cs_test_review1")).toBe("pending");
  });

  it("says failed when Stripe reported the payment as failed, and promises nothing for links closed without payment", async () => {
    await insert("f", "cs_test_failed1", "failed");
    await insert("g", "cs_test_expired1", "expired");
    await insert("h", "cs_test_canceled1", "canceled");
    expect(await publicPaymentStatus("cs_test_failed1")).toBe("failed");
    expect(await publicPaymentStatus("cs_test_expired1")).toBe("unknown");
    expect(await publicPaymentStatus("cs_test_canceled1")).toBe("unknown");
  });

  it("gives nothing away for unknown, missing or malformed session ids", async () => {
    expect(await publicPaymentStatus("cs_test_unknown")).toBe("unknown");
    expect(await publicPaymentStatus(null)).toBe("unknown");
    expect(await publicPaymentStatus("' OR 1=1 --")).toBe("unknown");
    expect(await publicPaymentStatus(`cs_test_${"x".repeat(400)}`)).toBe("unknown");
  });

  it("never writes: visiting the page cannot confirm a payment", async () => {
    await insert("e", "cs_test_open2", "open");
    const before = await snapshot();
    await publicPaymentStatus("cs_test_open2");
    await publicPaymentStatus("cs_test_paid1");
    expect(await snapshot()).toBe(before);
  });
});
