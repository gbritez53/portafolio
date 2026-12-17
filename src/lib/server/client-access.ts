// Who may see a client: the vault user's team member must be one of its owners.
// Unassigned clients (owners = '') are visible to nobody.
import type { Client as Database } from "@libsql/client";
import { json } from "@/lib/api-response";
import { TEAM_MEMBER_REQUIRED, teamMembers } from "@/lib/client-owner";

export function teamMemberRequired(): Response {
  return json({ error: "Elige quién eres del equipo para ver tus clientes.", code: TEAM_MEMBER_REQUIRED }, { status: 409 });
}

export function clientNotFound(): Response {
  return json({ error: "El cliente no existe." }, { status: 404 });
}

/**
 * SQL condition "the client's owners include the bound team member" for the clients table (or alias).
 * Commas around both sides so "kevs" never matches "kevsito".
 */
export function ownedBy(alias = "clients"): string {
  return `instr(',' || ${alias}.owners || ',', ',' || ? || ',') > 0`;
}

export async function getTeamMember(database: Database, userId: string): Promise<string | null> {
  const result = await database.execute({ sql: "SELECT team_member FROM vault_users WHERE id = ?", args: [userId] });
  const value = result.rows[0]?.team_member;
  return typeof value === "string" && value ? value : null;
}

export async function takenTeamMembers(database: Database): Promise<string[]> {
  const result = await database.execute("SELECT team_member FROM vault_users WHERE team_member IS NOT NULL ORDER BY team_member");
  return result.rows.map((row) => String(row.team_member));
}

export type ClaimResult = "linked" | "already_linked" | "taken" | "invalid";

/** Links a vault user to a team member once. It cannot be changed from the panel afterwards. */
export async function claimTeamMember(database: Database, userId: string, teamMember: string): Promise<ClaimResult> {
  if (!teamMembers().some((member) => member.id === teamMember)) return "invalid";
  if (await getTeamMember(database, userId)) return "already_linked";

  try {
    const result = await database.execute({
      sql: "UPDATE vault_users SET team_member = ? WHERE id = ? AND team_member IS NULL",
      args: [teamMember, userId],
    });
    if (result.rowsAffected === 1) return "linked";
    return (await getTeamMember(database, userId)) ? "already_linked" : "invalid";
  } catch (error) {
    // The unique index decides when two users race for the same person.
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return "taken";
    throw error;
  }
}

export async function visibleClientIds(database: Database, teamMember: string): Promise<string[]> {
  const result = await database.execute({ sql: `SELECT id FROM clients WHERE ${ownedBy()}`, args: [teamMember] });
  return result.rows.map((row) => String(row.id));
}

export async function canAccessClient(database: Database, clientId: string, teamMember: string): Promise<boolean> {
  const result = await database.execute({ sql: `SELECT 1 FROM clients WHERE id = ? AND ${ownedBy()}`, args: [clientId, teamMember] });
  return result.rows.length > 0;
}

export async function canAccessSubscription(database: Database, subscriptionId: string, teamMember: string): Promise<boolean> {
  const result = await database.execute({
    sql: `SELECT 1 FROM subscriptions s JOIN clients c ON c.id = s.client_id WHERE s.id = ? AND ${ownedBy("c")}`,
    args: [subscriptionId, teamMember],
  });
  return result.rows.length > 0;
}

export async function canAccessPayment(database: Database, paymentId: string, teamMember: string): Promise<boolean> {
  const result = await database.execute({
    sql: `SELECT 1 FROM payments p JOIN subscriptions s ON s.id = p.subscription_id JOIN clients c ON c.id = s.client_id
      WHERE p.id = ? AND ${ownedBy("c")}`,
    args: [paymentId, teamMember],
  });
  return result.rows.length > 0;
}
