import { createClient, type Client as Database } from "@libsql/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  canAccessClient,
  canAccessPayment,
  canAccessSubscription,
  claimTeamMember,
  getTeamMember,
  takenTeamMembers,
  visibleClientIds,
} from "@/lib/server/client-access";

let database: Database;

async function seed() {
  await database.batch([
    "CREATE TABLE vault_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, team_member TEXT)",
    "CREATE UNIQUE INDEX vault_users_team_member_idx ON vault_users(team_member)",
    "CREATE TABLE clients (id TEXT PRIMARY KEY, client_name TEXT NOT NULL, owners TEXT NOT NULL DEFAULT '')",
    "CREATE TABLE subscriptions (id TEXT PRIMARY KEY, client_id TEXT NOT NULL)",
    "CREATE TABLE payments (id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL)",
    "INSERT INTO vault_users (id, name) VALUES ('u1', 'Uno'), ('u2', 'Dos')",
    "INSERT INTO clients (id, client_name, owners) VALUES ('mine', 'A', 'kevs'), ('shared', 'B', 'kevs,gabriel'), ('theirs', 'C', 'gabriel'), ('orphan', 'D', '')",
    "INSERT INTO subscriptions (id, client_id) VALUES ('s-mine', 'mine'), ('s-theirs', 'theirs'), ('s-orphan', 'orphan')",
    "INSERT INTO payments (id, subscription_id) VALUES ('p-mine', 's-mine'), ('p-theirs', 's-theirs')",
  ], "write");
}

beforeEach(async () => {
  database = createClient({ url: ":memory:" });
  await seed();
});

describe("team member link", () => {
  it("starts unlinked and can be claimed once", async () => {
    expect(await getTeamMember(database, "u1")).toBeNull();
    expect(await claimTeamMember(database, "u1", "kevs")).toBe("linked");
    expect(await getTeamMember(database, "u1")).toBe("kevs");
    expect(await claimTeamMember(database, "u1", "gabriel")).toBe("already_linked");
    expect(await getTeamMember(database, "u1")).toBe("kevs");
  });

  it("does not let two users claim the same team member", async () => {
    await claimTeamMember(database, "u1", "kevs");
    expect(await claimTeamMember(database, "u2", "kevs")).toBe("taken");
    expect(await getTeamMember(database, "u2")).toBeNull();
    expect(await takenTeamMembers(database)).toEqual(["kevs"]);
  });

  it("rejects ids that are not in the team", async () => {
    expect(await claimTeamMember(database, "u1", "intruso")).toBe("invalid");
    expect(await claimTeamMember(database, "u1", "kevs,gabriel")).toBe("invalid");
    expect(await getTeamMember(database, "u1")).toBeNull();
  });
});

describe("client visibility", () => {
  it("lists own and shared clients, never others' or unassigned ones", async () => {
    expect((await visibleClientIds(database, "kevs")).sort()).toEqual(["mine", "shared"]);
    expect((await visibleClientIds(database, "gabriel")).sort()).toEqual(["shared", "theirs"]);
  });

  it("does not match a member id that is only a prefix of another", async () => {
    await database.execute("INSERT INTO clients (id, client_name, owners) VALUES ('long', 'E', 'kevsito')");
    expect(await canAccessClient(database, "long", "kevs")).toBe(false);
  });

  it("checks access through clients, subscriptions and payments", async () => {
    expect(await canAccessClient(database, "mine", "kevs")).toBe(true);
    expect(await canAccessClient(database, "theirs", "kevs")).toBe(false);
    expect(await canAccessClient(database, "orphan", "kevs")).toBe(false);
    expect(await canAccessClient(database, "missing", "kevs")).toBe(false);

    expect(await canAccessSubscription(database, "s-mine", "kevs")).toBe(true);
    expect(await canAccessSubscription(database, "s-theirs", "kevs")).toBe(false);
    expect(await canAccessSubscription(database, "s-orphan", "kevs")).toBe(false);

    expect(await canAccessPayment(database, "p-mine", "kevs")).toBe(true);
    expect(await canAccessPayment(database, "p-theirs", "kevs")).toBe(false);
  });
});
