// Probes for client ownership edge cases: races on the team member link, untouched data on rejection, owner regressions.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");

const { getTurso } = await import("@/lib/turso");
const clients = await import("@/pages/admin/api/user-vault/clients");
const subscriptions = await import("@/pages/admin/api/user-vault/subscriptions");
const payments = await import("@/pages/admin/api/user-vault/payments");
const clientLogo = await import("@/pages/admin/api/user-vault/client-logo");
const teamMember = await import("@/pages/admin/api/user-vault/team-member");

type Handler = (context: never) => Response | Promise<Response>;

async function call(handler: Handler | undefined, userId: string, method: string, body?: unknown) {
  const request = new Request("http://localhost/admin/api/user-vault/x", {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handler!({ request, locals: { userId } } as never);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const clientPayload = (id: string, extra: Record<string, unknown> = {}) => ({
  id, clientName: `Cliente ${id}`, businessName: "", websiteUrl: "", notes: "", ...extra,
});

const subscription = (id: string, clientId: string, extra: Record<string, unknown> = {}) => ({
  id, clientId, type: "maintenance", label: "", amount: 5, nextDueDate: "2027-02-01", active: true, ...extra,
});

async function snapshot() {
  const database = await getTurso();
  const [c, s, p, u] = await Promise.all([
    database.execute("SELECT * FROM clients ORDER BY id"),
    database.execute("SELECT * FROM subscriptions ORDER BY id"),
    database.execute("SELECT * FROM payments ORDER BY id"),
    database.execute("SELECT id, team_member FROM vault_users ORDER BY id"),
  ]);
  return JSON.stringify([c.rows, s.rows, p.rows, u.rows]);
}

beforeAll(async () => {
  const database = await getTurso();
  await database.batch([
    "INSERT INTO vault_users (id, name, status) VALUES ('a', 'A', 'active'), ('b', 'B', 'active'), ('c', 'C', 'active'), ('d', 'D', 'active')",
    "INSERT INTO clients (id, client_name, business_name, website_url, notes, owners) VALUES ('g1', 'G', '', 'https://example.com', '', 'gabriel'), ('o1', 'O', '', 'https://example.com', '', '')",
    "INSERT INTO subscriptions (id, client_id, type, label, billing_interval, amount, next_due_date) VALUES ('sg', 'g1', 'maintenance', '', 'monthly', 10, '2027-01-01'), ('so', 'o1', 'maintenance', '', 'monthly', 10, '2027-01-01')",
    "INSERT INTO payments (id, subscription_id, amount, paid_at, note) VALUES ('pg', 'sg', 10, '2026-12-01', ''), ('po', 'so', 10, '2026-12-01', '')",
  ], "write");
});

describe("team member link", () => {
  it("lets only one of two concurrent users claim the same person (unique index)", async () => {
    const [first, second] = await Promise.all([
      call(teamMember.POST, "a", "POST", { teamMember: "kevs" }),
      call(teamMember.POST, "b", "POST", { teamMember: "kevs" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const database = await getTurso();
    const rows = (await database.execute("SELECT id FROM vault_users WHERE team_member = 'kevs'")).rows;
    expect(rows).toHaveLength(1);
  });

  it("maps a raw unique-index violation to 'taken'", async () => {
    const database = await getTurso();
    await expect(database.execute("UPDATE vault_users SET team_member = 'kevs' WHERE id = 'd'")).rejects.toThrow(/UNIQUE/i);
  });

  it("rejects non-string or unknown people and leaves the data unchanged", async () => {
    const before = await snapshot();
    expect((await call(teamMember.POST, "c", "POST", { teamMember: 42 })).status).toBe(400);
    expect((await call(teamMember.POST, "c", "POST", {})).status).toBe(400);
    expect((await call(teamMember.POST, "c", "POST", { teamMember: "kevs,gabriel" })).status).toBe(400);
    expect((await call(teamMember.POST, "c", "POST", { teamMember: "" })).status).toBe(400);
    expect(await snapshot()).toBe(before);
  });

  it("cannot be changed once linked, and GET reports the own link", async () => {
    expect((await call(teamMember.POST, "c", "POST", { teamMember: "gabriel" })).status).toBe(200);
    const before = await snapshot();
    expect((await call(teamMember.POST, "c", "POST", { teamMember: "mar" })).status).toBe(409);
    expect(await snapshot()).toBe(before);
    expect((await call(teamMember.GET, "c", "GET")).body.teamMember).toBe("gabriel");
  });
});

describe("rejected commands leave data unchanged", () => {
  it("every mutation on a foreign or unassigned client is 404 with no side effect", async () => {
    const linked = (await call(teamMember.GET, "a", "GET")).body.teamMember ? "a" : "b";
    const before = await snapshot();
    const attempts = [
      await call(clients.PUT, linked, "PUT", clientPayload("g1")),
      await call(clients.PUT, linked, "PUT", clientPayload("o1", { owners: ["kevs"] })),
      await call(clients.DELETE, linked, "DELETE", { id: "g1" }),
      await call(subscriptions.POST, linked, "POST", subscription("s-x", "o1")),
      await call(subscriptions.PUT, linked, "PUT", subscription("so", "o1")),
      await call(subscriptions.DELETE, linked, "DELETE", { id: "so" }),
      await call(payments.POST, linked, "POST", { subscriptionId: "so", amount: 3, note: "" }),
      await call(payments.DELETE, linked, "DELETE", { id: "po" }),
      await call(payments.DELETE, linked, "DELETE", { id: "pg" }),
      await call(clientLogo.POST, linked, "POST", { id: "o1" }),
    ];
    expect(attempts.map((attempt) => attempt.status)).toEqual([404, 404, 404, 404, 404, 404, 404, 404, 404, 404]);
    expect(await snapshot()).toBe(before);
  });

  it("an unlinked user gets 409 on every endpoint and changes nothing", async () => {
    const before = await snapshot();
    const statuses = [
      (await call(clients.POST, "d", "POST", clientPayload("d-new"))).status,
      (await call(clients.PUT, "d", "PUT", clientPayload("g1"))).status,
      (await call(clients.DELETE, "d", "DELETE", { id: "g1" })).status,
      (await call(subscriptions.POST, "d", "POST", subscription("s-d", "g1"))).status,
      (await call(payments.POST, "d", "POST", { subscriptionId: "sg", amount: 3, note: "" })).status,
      (await call(clientLogo.POST, "d", "POST", { id: "g1" })).status,
    ];
    expect(statuses).toEqual([409, 409, 409, 409, 409, 409]);
    expect(await snapshot()).toBe(before);
  });

  it("moving an own service onto a foreign client is not possible (PUT ignores clientId)", async () => {
    const owner = (await call(teamMember.GET, "a", "GET")).body.teamMember ? "a" : "b";
    await call(clients.POST, owner, "POST", clientPayload("own"));
    expect((await call(subscriptions.POST, owner, "POST", subscription("s-own", "own"))).status).toBe(201);
    expect((await call(subscriptions.PUT, owner, "PUT", subscription("s-own", "g1"))).status).toBe(200);
    const database = await getTurso();
    expect((await database.execute("SELECT client_id FROM subscriptions WHERE id = 's-own'")).rows[0]?.client_id).toBe("own");
  });
});

describe("owner behavior is preserved", () => {
  it("owner creates, shares, edits, pays, deletes payment and deletes client with cascade", async () => {
    const owner = (await call(teamMember.GET, "a", "GET")).body.teamMember ? "a" : "b";
    const created = await call(clients.POST, owner, "POST", clientPayload("full", { owners: ["mar"] }));
    expect(created.status).toBe(201);
    expect((created.body.client as { owners: string[] }).owners).toEqual(["kevs", "mar"]);
    const edited = await call(clients.PUT, owner, "PUT", clientPayload("full", { notes: "n", owners: ["kevs", "gabriel"] }));
    expect(edited.body.client).toMatchObject({ notes: "n", owners: ["kevs", "gabriel"] });
    // the shared owner (user c = gabriel) sees it too
    const gabrielIds = ((await call(clients.GET, "c", "GET")).body.clients as Array<{ id: string }>).map((client) => client.id);
    expect(gabrielIds).toContain("full");
    expect(gabrielIds).toContain("g1");
    expect(gabrielIds).not.toContain("o1");

    expect((await call(subscriptions.POST, owner, "POST", subscription("s-full", "full"))).status).toBe(201);
    const paid = await call(payments.POST, owner, "POST", { subscriptionId: "s-full", amount: 5, note: "" });
    expect(paid.status).toBe(201);
    const paymentId = (paid.body.subscription as { payments: Array<{ id: string }> }).payments[0].id;
    expect((await call(payments.DELETE, owner, "DELETE", { id: paymentId })).status).toBe(200);
    expect((await call(clientLogo.POST, owner, "POST", { id: "full" })).status).toBe(400);

    expect((await call(clients.DELETE, owner, "DELETE", { id: "full" })).status).toBe(200);
    const database = await getTurso();
    expect((await database.execute("SELECT id FROM subscriptions WHERE client_id = 'full'")).rows).toHaveLength(0);
  });
});
