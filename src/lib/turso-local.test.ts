// docs/stripe-checkout.md §0, end to end: a local SQLite file with an empty TURSO_AUTH_TOKEN opens and gets its tables.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "turso-local-"));
vi.stubEnv("TURSO_DATABASE_URL", `file:${join(directory, "local-agents.db")}`);
vi.stubEnv("TURSO_AUTH_TOKEN", "");
vi.stubEnv("VERCEL_ENV", "");
vi.stubEnv("PROD", false);
const { getTurso } = await import("@/lib/turso");

afterAll(async () => {
  (await getTurso()).close();
  rmSync(directory, { recursive: true, force: true });
});

it("opens a local file database with an empty token and creates the schema", async () => {
  const tables = (await (await getTurso()).execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agent_orders', 'agent_checkout_sessions')")).rows.map((row) => String(row.name)).sort();
  expect(tables).toEqual(["agent_checkout_sessions", "agent_orders"]);
});
