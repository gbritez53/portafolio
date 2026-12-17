// End-to-end ownership checks on the client endpoints, against the real schema in an in-memory database.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("TURSO_DATABASE_URL", ":memory:");
vi.stubEnv("TURSO_AUTH_TOKEN", "test");

const { getTurso } = await import("@/lib/turso");
const clients = await import("@/pages/admin/api/user-vault/clients");
const subscriptions = await import("@/pages/admin/api/user-vault/subscriptions");
const payments = await import("@/pages/admin/api/user-vault/payments");
const clientLogo = await import("@/pages/admin/api/user-vault/client-logo");
const teamMember = await import("@/pages/admin/api/user-vault/team-member");
const users = await import("@/pages/admin/api/users");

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

async function row(sql: string, args: string[]) {
  const database = await getTurso();
  return (await database.execute({ sql, args })).rows[0];
}

beforeAll(async () => {
  const database = await getTurso();
  await database.batch([
    "INSERT INTO vault_users (id, name, status) VALUES ('kevs-user', 'K', 'active'), ('gabi-user', 'G', 'active'), ('new-user', 'N', 'active')",
    "INSERT INTO clients (id, client_name, business_name, website_url, notes, owners) VALUES ('theirs', 'Ajeno', '', 'https://example.com', '', 'gabriel'), ('shared', 'Compartido', '', '', '', 'kevs,gabriel'), ('orphan', 'Huerfano', '', '', '', '')",
    "INSERT INTO subscriptions (id, client_id, type, label, billing_interval, amount, next_due_date) VALUES ('s-theirs', 'theirs', 'maintenance', '', 'monthly', 10, '2027-01-01')",
    "INSERT INTO payments (id, subscription_id, amount, paid_at, note) VALUES ('p-theirs', 's-theirs', 10, '2026-12-01', '')",
  ], "write");
});

describe("team member", () => {
  it("asks to pick a team member before listing clients", async () => {
    const response = await call(clients.GET, "new-user", "GET");
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("team_member_required");
  });

  it("links once and refuses a second pick or a taken person", async () => {
    expect((await call(teamMember.POST, "kevs-user", "POST", { teamMember: "kevs" })).status).toBe(200);
    expect((await call(teamMember.POST, "gabi-user", "POST", { teamMember: "gabriel" })).status).toBe(200);
    expect((await call(teamMember.POST, "kevs-user", "POST", { teamMember: "gabriel" })).status).toBe(409);
    expect((await call(teamMember.POST, "new-user", "POST", { teamMember: "kevs" })).status).toBe(409);
    expect((await call(teamMember.POST, "new-user", "POST", { teamMember: "nadie" })).status).toBe(400);
    expect(await call(teamMember.GET, "new-user", "GET")).toEqual({ status: 200, body: { teamMember: null, taken: ["gabriel", "kevs"] } });
  });

  it("lists each vault user with its team member so the picker can show the photo", async () => {
    const response = await call(users.GET, "new-user", "GET");
    expect(response.status).toBe(200);
    const byId = Object.fromEntries((response.body.users as Array<{ id: string; teamMember: string | null }>).map((user) => [user.id, user.teamMember]));
    expect(byId).toEqual({ "kevs-user": "kevs", "gabi-user": "gabriel", "new-user": null });
  });
});

describe("clients", () => {
  it("creates a client owned by its creator even when no owner is sent", async () => {
    const response = await call(clients.POST, "kevs-user", "POST", clientPayload("mine", { owners: [] }));
    expect(response.status).toBe(201);
    expect((response.body.client as { owners: string[] }).owners).toEqual(["kevs"]);
    expect((await row("SELECT owners FROM clients WHERE id = ?", ["mine"]))?.owners).toBe("kevs");
  });

  it("lists own and shared clients only, never others' or unassigned ones", async () => {
    const response = await call(clients.GET, "kevs-user", "GET");
    const ids = (response.body.clients as Array<{ id: string }>).map((client) => client.id).sort();
    expect(ids).toEqual(["mine", "shared"]);
  });

  it("refuses to edit or delete someone else's client and leaves it untouched", async () => {
    expect((await call(clients.PUT, "kevs-user", "PUT", clientPayload("theirs", { owners: ["kevs"] }))).status).toBe(404);
    expect((await call(clients.DELETE, "kevs-user", "DELETE", { id: "theirs" })).status).toBe(404);
    expect((await call(clients.DELETE, "kevs-user", "DELETE", { id: "orphan" })).status).toBe(404);
    expect(await row("SELECT client_name, owners FROM clients WHERE id = ?", ["theirs"])).toMatchObject({ client_name: "Ajeno", owners: "gabriel" });
    expect(await row("SELECT id FROM clients WHERE id = ?", ["orphan"])).toBeDefined();
  });

  it("rejects leaving a client without owners", async () => {
    expect((await call(clients.PUT, "kevs-user", "PUT", clientPayload("mine", { owners: [] }))).status).toBe(400);
    expect((await row("SELECT owners FROM clients WHERE id = ?", ["mine"]))?.owners).toBe("kevs");
  });

  it("keeps the owners when an old panel sends none (previous behavior)", async () => {
    const response = await call(clients.PUT, "kevs-user", "PUT", clientPayload("mine", { notes: "nota" }));
    expect(response.status).toBe(200);
    expect(response.body.client).toMatchObject({ notes: "nota", owners: ["kevs"] });
  });

  it("hands a client over: it leaves the editor's list and reaches the new owner", async () => {
    await call(clients.POST, "kevs-user", "POST", clientPayload("handoff"));
    expect((await call(clients.PUT, "kevs-user", "PUT", clientPayload("handoff", { owners: ["gabriel"] }))).status).toBe(200);
    const kevs = (await call(clients.GET, "kevs-user", "GET")).body.clients as Array<{ id: string }>;
    const gabriel = (await call(clients.GET, "gabi-user", "GET")).body.clients as Array<{ id: string }>;
    expect(kevs.some((client) => client.id === "handoff")).toBe(false);
    expect(gabriel.some((client) => client.id === "handoff")).toBe(true);
  });
});

describe("subscriptions, payments and logo", () => {
  const subscription = (id: string, clientId: string) => ({
    id, clientId, type: "maintenance", label: "", amount: 5, nextDueDate: "2027-02-01", active: true,
  });

  it("refuses services on someone else's client", async () => {
    expect((await call(subscriptions.POST, "kevs-user", "POST", subscription("s-new", "theirs"))).status).toBe(404);
    expect((await call(subscriptions.PUT, "kevs-user", "PUT", subscription("s-theirs", "theirs"))).status).toBe(404);
    expect((await call(subscriptions.DELETE, "kevs-user", "DELETE", { id: "s-theirs" })).status).toBe(404);
    expect(await row("SELECT amount FROM subscriptions WHERE id = ?", ["s-theirs"])).toMatchObject({ amount: 10 });
    expect(await row("SELECT id FROM subscriptions WHERE id = ?", ["s-new"])).toBeUndefined();
  });

  it("refuses payments on someone else's service", async () => {
    expect((await call(payments.POST, "kevs-user", "POST", { subscriptionId: "s-theirs", amount: 10, note: "" })).status).toBe(404);
    expect((await call(payments.DELETE, "kevs-user", "DELETE", { id: "p-theirs" })).status).toBe(404);
    expect(await row("SELECT next_due_date FROM subscriptions WHERE id = ?", ["s-theirs"])).toMatchObject({ next_due_date: "2027-01-01" });
    expect(await row("SELECT id FROM payments WHERE id = ?", ["p-theirs"])).toBeDefined();
  });

  it("refuses to fetch the logo of someone else's client", async () => {
    expect((await call(clientLogo.POST, "kevs-user", "POST", { id: "theirs" })).status).toBe(404);
  });

  it("still lets the owner manage services and payments", async () => {
    expect((await call(subscriptions.POST, "kevs-user", "POST", subscription("s-mine", "mine"))).status).toBe(201);
    const paid = await call(payments.POST, "kevs-user", "POST", { subscriptionId: "s-mine", amount: 5, note: "" });
    expect(paid.status).toBe(201);
    expect(paid.body.subscription).toMatchObject({ nextDueDate: "2027-03-01" });
  });
});
