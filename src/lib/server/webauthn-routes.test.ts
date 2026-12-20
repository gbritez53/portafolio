// Passkey option endpoints: a host that does not match WEBAUTHN_RP_ID / WEBAUTHN_ORIGINS is refused before the
// ceremony, with a clear message; diagnostics are flagged only outside Production.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { call } from "@/lib/server/agents/test-helpers";

const PREVIEW = "https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app";
vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");
vi.stubEnv("WEBAUTHN_RP_ID", new URL(PREVIEW).hostname);
vi.stubEnv("WEBAUTHN_ORIGINS", PREVIEW);

const { getTurso } = await import("@/lib/turso");
const registerOptions = await import("@/pages/admin/api/webauthn/register/options");
const authenticateOptions = await import("@/pages/admin/api/webauthn/authenticate/options");

beforeAll(async () => {
  const database = await getTurso();
  await database.execute("INSERT INTO vault_users (id, name, status) VALUES ('u-pending', 'Nuevo', 'pending')");
  await database.execute("INSERT INTO vault_users (id, name, status) VALUES ('u-active', 'Activo', 'active')");
  await database.execute(`INSERT INTO webauthn_credentials (credential_id, user_id, public_key, counter, transports, prf_capable, label)
    VALUES ('cred-1', 'u-active', 'pk', 0, 'internal', 1, 'Mac')`);
});

afterEach(() => {
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("PROD", false);
});

const post = (handler: typeof registerOptions.POST, userId: string, origin: string) =>
  call(handler, { method: "POST", body: { userId }, headers: { Origin: origin }, url: `${origin}/admin/api/webauthn/x` });

describe("register/options", () => {
  it("issues options for the configured Preview origin and flags diagnostics in Preview", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const response = await post(registerOptions.POST, "u-pending", PREVIEW);
    expect(response.status).toBe(200);
    expect(response.body.options.rp).toEqual({ id: new URL(PREVIEW).hostname, name: "Panel privado" });
    expect(response.body.diagnostics).toBe(true);
  });

  it("never flags diagnostics in Production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PROD", true);
    const response = await post(registerOptions.POST, "u-pending", PREVIEW);
    expect(response.status).toBe(200);
    expect(response.body.diagnostics).toBe(false);
  });

  it("refuses a per-deployment URL that is not in WEBAUTHN_ORIGINS, before any challenge is stored", async () => {
    const database = await getTurso();
    const before = (await database.execute("SELECT COUNT(*) AS n FROM webauthn_challenges")).rows[0].n;
    const response = await post(registerOptions.POST, "u-pending", "https://portafolio-abc123-gbritez53s-projects.vercel.app");
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS.");
    expect((await database.execute("SELECT COUNT(*) AS n FROM webauthn_challenges")).rows[0].n).toBe(before);
  });
});

describe("authenticate/options", () => {
  it("refuses an unconfigured origin and serves the configured one", async () => {
    expect((await post(authenticateOptions.POST, "u-active", "https://portafolio-abc123-gbritez53s-projects.vercel.app")).status).toBe(400);
    const response = await post(authenticateOptions.POST, "u-active", PREVIEW);
    expect(response.status).toBe(200);
    expect(response.body.options.rpId).toBe(new URL(PREVIEW).hostname);
  });
});
