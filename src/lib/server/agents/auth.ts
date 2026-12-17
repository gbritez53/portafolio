// Identidad de agentes: invitacion de un solo uso, frase de acceso con scrypt y sesiones propias.
// Es una frontera independiente: no usa ni conoce la contrasena maestra, las passkeys ni la boveda.
import { randomBytes, randomUUID } from "node:crypto";
import { tokenHash } from "@/lib/site-session";
import { hashPanelPassword, verifyPanelPassword } from "@/lib/server/panel-password";
import { getTurso } from "@/lib/turso";
import { activityStatement } from "@/lib/server/agents/activity";
import type { AgentStatus } from "@/types/agents";

export const AGENT_COOKIE = "dc-agent-session";
export const AGENT_SESSION_SECONDS = 12 * 60 * 60;
export const INVITATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSPHRASE_MIN_LENGTH = 16;
export const PASSPHRASE_MAX_LENGTH = 256;
export const agentCookieOptions = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: import.meta.env.PROD,
  path: "/api/agent",
  maxAge: AGENT_SESSION_SECONDS,
};

/** Rate limit compartido por login y canje de invitacion. */
export const AGENT_RATE_LIMIT = { ipPrefix: "agent:", globalKey: "agent:global", globalLimit: 100 };

export const DEFAULT_AGENT = { handle: "dot", displayName: "Dot" } as const;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const newToken = () => randomBytes(32).toString("base64url");

// Hash de referencia para igualar el tiempo de respuesta cuando el agente no existe o no tiene credencial.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPanelPassword(newToken()));

/**
 * Registra un agente (estado pending, sin credencial) y sus ajustes por defecto si aun no existe.
 * Idempotente por handle. Devuelve el id del agente.
 */
export async function ensureAgent(handle: string = DEFAULT_AGENT.handle, displayName: string = DEFAULT_AGENT.displayName, ownerUserId = ""): Promise<string> {
  const database = await getTurso();
  const id = randomUUID();
  const now = new Date().toISOString();
  const activity = activityStatement({
    agentId: id, actor: ownerUserId ? "owner" : "system", actorId: ownerUserId, source: "server", action: "agent.created",
    entityType: "agent", entityId: id, result: "Pendiente de vincular",
  }, { onlyIfChanged: true });
  const results = await database.batch([
    { sql: "INSERT INTO agents (id, handle, display_name, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING", args: [id, handle, displayName, now, now] },
    activity.statement,
    { sql: "INSERT INTO agent_settings (agent_id, updated_at) SELECT id, ? FROM agents WHERE handle = ? ON CONFLICT(agent_id) DO NOTHING", args: [now, handle] },
    { sql: "SELECT id FROM agents WHERE handle = ?", args: [handle] },
  ], "write");
  return String(results[3].rows[0].id);
}

async function agentExists(agentId: string): Promise<boolean> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT 1 FROM agents WHERE id = ?", args: [agentId] });
  return result.rows.length === 1;
}

function invitationStatements(agentId: string, createdBy: string, code: string, now: number) {
  return [
    // Una sola invitacion viva por agente: crear otra invalida la anterior.
    { sql: "DELETE FROM agent_invitations WHERE agent_id = ? AND used_at IS NULL", args: [agentId] },
    {
      sql: "INSERT INTO agent_invitations (id, agent_id, code_hash, expires_at, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)",
      args: [randomUUID(), agentId, tokenHash(code), now + INVITATION_TTL_MS, now, createdBy],
    },
  ];
}

/** Crea la invitacion. El codigo en claro solo se devuelve aqui (una vez); se guarda su sha256. null si el agente no existe. */
export async function createInvitation(agentId: string, ownerUserId = ""): Promise<{ code: string; expiresAt: number } | null> {
  if (!await agentExists(agentId)) return null;
  const database = await getTurso();
  const code = newToken();
  const now = Date.now();
  await database.batch([
    ...invitationStatements(agentId, ownerUserId, code, now),
    activityStatement({ agentId, actor: "owner", actorId: ownerUserId, source: "server", action: "invitation.created", entityType: "agent", entityId: agentId, result: "Válida durante 24 horas" }).statement,
  ], "write");
  return { code, expiresAt: now + INVITATION_TTL_MS };
}

export type RedeemResult = { ok: true; handle: string } | { ok: false };

/**
 * Canjea la invitacion y fija la frase de acceso. El consumo es atomico (UPDATE ... WHERE used_at IS NULL):
 * dos canjes simultaneos no pueden ganar los dos. Una credencial nueva cierra las sesiones anteriores.
 */
export async function redeemInvitation(code: string, passphrase: string): Promise<RedeemResult> {
  if (!TOKEN_PATTERN.test(code)) return { ok: false };
  const database = await getTurso();
  const codeHash = tokenHash(code);
  const live = await database.execute({ sql: "SELECT 1 FROM agent_invitations WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?", args: [codeHash, Date.now()] });
  if (live.rows.length !== 1) return { ok: false };

  const passphraseHash = await hashPanelPassword(passphrase);
  const ref = randomUUID();
  const now = Date.now();
  const iso = new Date(now).toISOString();
  const agentOfRef = "(SELECT agent_id FROM agent_invitations WHERE redeem_ref = ?)";
  const results = await database.batch([
    { sql: "UPDATE agent_invitations SET used_at = ?, redeem_ref = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?", args: [now, ref, codeHash, now] },
    {
      sql: `UPDATE agents SET passphrase_hash = ?, status = CASE WHEN status = 'pending' THEN 'active' ELSE status END,
        credential_updated_at = ?, updated_at = ?, version = version + 1 WHERE id = ${agentOfRef}`,
      args: [passphraseHash, iso, iso, ref],
    },
    { sql: `DELETE FROM agent_sessions WHERE agent_id = ${agentOfRef}`, args: [ref] },
    {
      sql: `INSERT INTO agent_activity (id, agent_id, actor, actor_id, source, action, entity_type, entity_id, result, created_at)
        SELECT ?, agent_id, 'agent', agent_id, 'server', 'invitation.redeemed', 'agent', agent_id, 'Credencial establecida', ? FROM agent_invitations WHERE redeem_ref = ?`,
      args: [randomUUID(), iso, ref],
    },
    { sql: "SELECT a.handle FROM agents a JOIN agent_invitations i ON i.agent_id = a.id WHERE i.redeem_ref = ?", args: [ref] },
  ], "write");
  if (results[0].rowsAffected !== 1 || results[4].rows.length !== 1) return { ok: false };
  return { ok: true, handle: String(results[4].rows[0].handle) };
}

/** Comprueba handle + frase y abre una sesion. null ante cualquier fallo (respuesta generica). */
export async function loginAgent(handle: string, passphrase: string): Promise<{ token: string; agentId: string } | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT id, status, passphrase_hash FROM agents WHERE handle = ?", args: [handle] });
  const row = result.rows[0];
  const stored = row && typeof row.passphrase_hash === "string" ? row.passphrase_hash : null;
  const valid = await verifyPanelPassword(passphrase, stored ?? await getDummyHash());
  if (!row || !stored || !valid || row.status !== "active") return null;

  const agentId = String(row.id);
  const token = newToken();
  const now = Date.now();
  await database.batch([
    { sql: "DELETE FROM agent_sessions WHERE expires_at <= ?", args: [now] },
    { sql: "INSERT INTO agent_sessions (token_hash, agent_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)", args: [tokenHash(token), agentId, now + AGENT_SESSION_SECONDS * 1000, now, now] },
    activityStatement({ agentId, actor: "agent", source: "server", action: "session.login", entityType: "session", entityId: null, result: "Sesión iniciada" }).statement,
  ], "write");
  return { token, agentId };
}

/** Resuelve la sesion (ventana deslizante de 12 h). Solo vale si el agente sigue activo. */
export async function resolveAgentSession(token: string | undefined): Promise<string | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const database = await getTurso();
  const now = Date.now();
  const result = await database.execute({
    sql: `UPDATE agent_sessions SET expires_at = ?, last_seen_at = ?
      WHERE token_hash = ? AND expires_at > ? AND agent_id IN (SELECT id FROM agents WHERE status = 'active')
      RETURNING agent_id`,
    args: [now + AGENT_SESSION_SECONDS * 1000, now, tokenHash(token), now],
  });
  return result.rows[0] ? String(result.rows[0].agent_id) : null;
}

export async function deleteAgentSession(token: string | undefined): Promise<void> {
  if (!token || !TOKEN_PATTERN.test(token)) return;
  const database = await getTurso();
  const hash = tokenHash(token);
  await database.batch([
    {
      sql: `INSERT INTO agent_activity (id, agent_id, actor, actor_id, source, action, entity_type, entity_id, result, created_at)
        SELECT ?, agent_id, 'agent', agent_id, 'server', 'session.logout', 'session', NULL, 'Sesión cerrada', ? FROM agent_sessions WHERE token_hash = ?`,
      args: [randomUUID(), new Date().toISOString(), hash],
    },
    { sql: "DELETE FROM agent_sessions WHERE token_hash = ?", args: [hash] },
  ], "write");
}

async function currentStatus(agentId: string): Promise<AgentStatus | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT status FROM agents WHERE id = ?", args: [agentId] });
  return result.rows[0] ? (String(result.rows[0].status) as AgentStatus) : null;
}

/** Suspende el acceso y cierra todas sus sesiones. Devuelve el estado final (null si no existe). */
export async function suspendAgent(agentId: string, ownerUserId = ""): Promise<AgentStatus | null> {
  const database = await getTurso();
  const now = new Date().toISOString();
  await database.batch([
    { sql: "UPDATE agents SET status = 'suspended', updated_at = ?, version = version + 1 WHERE id = ? AND status != 'suspended'", args: [now, agentId] },
    activityStatement({ agentId, actor: "owner", actorId: ownerUserId, source: "server", action: "agent.suspended", entityType: "agent", entityId: agentId, result: "Sesiones cerradas" }, { onlyIfChanged: true }).statement,
    { sql: "DELETE FROM agent_sessions WHERE agent_id = ?", args: [agentId] },
  ], "write");
  return currentStatus(agentId);
}

/** Reactiva el acceso. Sin credencial (aun no canjeo la invitacion) sigue en pending. */
export async function activateAgent(agentId: string, ownerUserId = ""): Promise<AgentStatus | null> {
  const database = await getTurso();
  const now = new Date().toISOString();
  await database.batch([
    { sql: "UPDATE agents SET status = 'active', updated_at = ?, version = version + 1 WHERE id = ? AND status != 'active' AND passphrase_hash IS NOT NULL", args: [now, agentId] },
    activityStatement({ agentId, actor: "owner", actorId: ownerUserId, source: "server", action: "agent.activated", entityType: "agent", entityId: agentId, result: "Acceso activo" }, { onlyIfChanged: true }).statement,
  ], "write");
  return currentStatus(agentId);
}

/** Cierra todas las sesiones del agente. Devuelve cuantas se revocaron (null si el agente no existe). */
export async function revokeSessions(agentId: string, ownerUserId = ""): Promise<number | null> {
  if (!await agentExists(agentId)) return null;
  const database = await getTurso();
  const results = await database.batch([
    { sql: "DELETE FROM agent_sessions WHERE agent_id = ?", args: [agentId] },
    activityStatement({ agentId, actor: "owner", actorId: ownerUserId, source: "server", action: "agent.sessions_revoked", entityType: "agent", entityId: agentId, result: "Sesiones revocadas" }).statement,
  ], "write");
  return results[0].rowsAffected;
}

/**
 * Restablece el acceso: borra la credencial, cierra sesiones, anula invitaciones vivas y emite una nueva.
 * Un agente suspendido sigue suspendido. Devuelve el codigo nuevo una sola vez (null si no existe).
 */
export async function resetAccess(agentId: string, ownerUserId = ""): Promise<{ code: string; expiresAt: number } | null> {
  if (!await agentExists(agentId)) return null;
  const database = await getTurso();
  const code = newToken();
  const now = Date.now();
  const iso = new Date(now).toISOString();
  await database.batch([
    {
      sql: `UPDATE agents SET passphrase_hash = NULL, status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'pending' END,
        credential_updated_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      args: [iso, iso, agentId],
    },
    { sql: "DELETE FROM agent_sessions WHERE agent_id = ?", args: [agentId] },
    ...invitationStatements(agentId, ownerUserId, code, now),
    activityStatement({ agentId, actor: "owner", actorId: ownerUserId, source: "server", action: "agent.access_reset", entityType: "agent", entityId: agentId, result: "Credencial anulada; nueva invitación emitida" }).statement,
  ], "write");
  return { code, expiresAt: now + INVITATION_TTL_MS };
}
