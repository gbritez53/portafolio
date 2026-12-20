// Turso connection settings: a local SQLite file needs no token; a remote database always does, and Production
// only ever uses a remote database.
import { describe, expect, it } from "vitest";
import { evaluateTursoConfig } from "@/lib/turso-config";
import { evaluateEnvironment } from "@/lib/server/environment";

const local = evaluateEnvironment("", false);
const preview = evaluateEnvironment("preview", true);
const production = evaluateEnvironment("production", true);

describe("evaluateTursoConfig", () => {
  it("accepts a local SQLite file or in-memory database without a token outside Production (docs/stripe-checkout.md §0)", () => {
    expect(evaluateTursoConfig("file:local-agents.db", "", local)).toEqual({ url: "file:local-agents.db" });
    expect(evaluateTursoConfig("file:local-agents.db", undefined, preview)).toEqual({ url: "file:local-agents.db" });
    expect(evaluateTursoConfig(":memory:", "", local)).toEqual({ url: ":memory:" });
  });

  it("still requires a token for every remote database, in any environment", () => {
    for (const url of ["libsql://agentes-test.turso.io", "https://agentes-test.turso.io", "wss://agentes-test.turso.io", "http://127.0.0.1:8080"]) {
      for (const environment of [local, preview, production]) {
        expect(evaluateTursoConfig(url, "", environment), `${url} ${environment.name}`).toBeNull();
        expect(evaluateTursoConfig(url, "   ", environment), `${url} ${environment.name}`).toBeNull();
      }
    }
    expect(evaluateTursoConfig("libsql://agentes.turso.io", "token-123", production)).toEqual({ url: "libsql://agentes.turso.io", authToken: "token-123" });
  });

  it("refuses a local database in Production, with or without a token", () => {
    expect(evaluateTursoConfig("file:local-agents.db", "", production)).toBeNull();
    expect(evaluateTursoConfig("file:local-agents.db", "token-123", production)).toBeNull();
    expect(evaluateTursoConfig(":memory:", "token-123", production)).toBeNull();
  });

  it("refuses a missing URL", () => {
    expect(evaluateTursoConfig(undefined, "token-123", local)).toBeNull();
    expect(evaluateTursoConfig("  ", "token-123", local)).toBeNull();
  });
});
