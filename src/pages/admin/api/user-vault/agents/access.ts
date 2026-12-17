import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { databaseFailure, isEnum, isUuid } from "@/lib/server/agents/api";
import { activateAgent, createInvitation, DEFAULT_AGENT, ensureAgent, resetAccess, revokeSessions, suspendAgent } from "@/lib/server/agents/auth";
import { ownerNotFound, requireOwner } from "@/lib/server/agents/owner";
import { listAgents } from "@/lib/server/agents/queries";
import { AGENT_ACCESS_NOTE, AGENT_PERMISSIONS } from "@/types/agents";

export const prerender = false;

const ACTIONS = ["ensure", "invite", "suspend", "activate", "revoke_sessions", "reset"] as const;

const findAgent = async (agentId: string) => (await listAgents()).find((agent) => agent.id === agentId) ?? null;
const invitationView = (invitation: { code: string; expiresAt: number }) => ({ code: invitation.code, expiresAt: new Date(invitation.expiresAt).toISOString() });

/** Acceso de los agentes: estado, credencial, sesiones activas y ultima actividad, mas sus permisos. Nunca devuelve codigos. */
export const GET: APIRoute = async ({ locals }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  try {
    return ok({ agents: await listAgents(), permissions: AGENT_PERMISSIONS, note: AGENT_ACCESS_NOTE });
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Gestion del acceso de Dot al panel (no controla el agente de ChatGPT). `ensure` registra a Dot (idempotente);
 * `invite` y `reset` devuelven el codigo de invitacion SOLO en esta respuesta; despues solo se guarda su hash.
 */
export const POST: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isEnum(body.action, ACTIONS)) return fail("Acción no válida. Usa ensure, invite, suspend, activate, revoke_sessions o reset.", 400);
  const action = body.action;
  if (action !== "ensure" && !isUuid(body.agentId)) return fail("Indica el agente.", 400);
  const agentId = body.agentId as string;
  try {
    switch (action) {
      case "ensure": {
        const id = await ensureAgent(DEFAULT_AGENT.handle, DEFAULT_AGENT.displayName, owner.userId);
        return ok({ agent: await findAgent(id) });
      }
      case "invite":
      case "reset": {
        const invitation = action === "invite" ? await createInvitation(agentId, owner.userId) : await resetAccess(agentId, owner.userId);
        if (!invitation) return ownerNotFound("El agente");
        return ok({ agent: await findAgent(agentId), invitation: invitationView(invitation) });
      }
      case "suspend":
      case "activate": {
        const status = action === "suspend" ? await suspendAgent(agentId, owner.userId) : await activateAgent(agentId, owner.userId);
        if (!status) return ownerNotFound("El agente");
        return ok({ agent: await findAgent(agentId) });
      }
      case "revoke_sessions": {
        const revoked = await revokeSessions(agentId, owner.userId);
        if (revoked === null) return ownerNotFound("El agente");
        return ok({ agent: await findAgent(agentId), revoked });
      }
    }
  } catch (error) {
    return databaseFailure(error);
  }
};
