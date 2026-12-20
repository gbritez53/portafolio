// The "quote sent" transition shared by the manual record (POST /api/agent/quote-action, action `send`) and the
// e-mail send (POST /api/agent/quote-email): sent_at, the atomic approval guard, the opportunity move to `contacted`
// and the frozen document of the sent revision. Both commands build their batch from these pieces, so the rule
// cannot drift between them.
import type { InStatement } from "@libsql/client";
import { ACTIVITY_EXISTS } from "@/lib/server/agents/activity";
import { agentNames, quoteDocumentContent, quoteDocumentStatement } from "@/lib/server/agents/quote-pdf";
import { currentEnvironment } from "@/lib/server/environment";
import { DEFAULT_APPROVAL_THRESHOLD_CENTS, type Quote } from "@/types/agents";

/** Encargo (oportunidad principal) de una oportunidad: su padre si es una ampliacion; si no, ella misma (como engagementRootId). */
const ROOT_OF = (quote: string) =>
  `COALESCE((SELECT COALESCE(o.parent_opportunity_id, o.id) FROM agent_opportunities o WHERE o.id = ${quote}.opportunity_id), ${quote}.opportunity_id)`;

/**
 * Regla de aprobacion repetida en SQL para que el envio y la aceptacion sean atomicos: aunque otro presupuesto
 * del mismo encargo (principal + ampliaciones) se cree o se vincule a la vez, el UPDATE no se aplica si el acumulado
 * alcanza el limite sin aprobacion vigente. Los vinculos se leen en el mismo UPDATE (los actuales).
 * Refers to the unaliased `agent_quotes` row being updated (or selected).
 */
export const APPROVAL_GUARD = `AND (
    agent_quotes.total_cents + (SELECT COALESCE(SUM(s.total_cents), 0) FROM agent_quotes s
      WHERE ${ROOT_OF("s")} = ${ROOT_OF("agent_quotes")} AND s.agent_id = agent_quotes.agent_id
        AND s.id != agent_quotes.id AND s.status NOT IN ('rejected', 'cancelled'))
      < COALESCE((SELECT approval_threshold_cents FROM agent_settings WHERE agent_id = agent_quotes.agent_id), ${DEFAULT_APPROVAL_THRESHOLD_CENTS})
    OR (SELECT a.decision FROM agent_quote_approvals a WHERE a.quote_id = agent_quotes.id AND a.revision = agent_quotes.revision
      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) = 'approved'
  )`;

/** Moves the quote's opportunity only if the command's activity row exists (the main statement applied). */
export function moveOpportunityStatement(input: { opportunityId: string; agentId: string; now: string; status: string; from: string[] }, activityId: string): InStatement {
  return {
    sql: `UPDATE agent_opportunities SET status = ?, updated_at = ?, version = version + 1
        WHERE id = ? AND agent_id = ? AND status IN (${input.from.map(() => "?").join(", ")}) AND ${ACTIVITY_EXISTS}`,
    args: [input.status, input.now, input.opportunityId, input.agentId, ...input.from, activityId],
  };
}

/** The versioned UPDATE of a quote command (`guard` is APPROVAL_GUARD or ''). */
export function quoteUpdateStatement(quote: Pick<Quote, "id" | "version">, agentId: string, sets: string[], args: Array<string | number>, guard: string): InStatement {
  return { sql: `UPDATE agent_quotes SET ${sets.join(", ")} WHERE id = ? AND agent_id = ? AND version = ? ${guard}`, args: [...args, quote.id, agentId, quote.version] };
}

export interface QuoteSendPieces {
  sets: string[];
  args: Array<string | number>;
  guard: string;
  sideEffects: Array<(activityId: string) => InStatement>;
}

/** What "sent" adds to the quote UPDATE, plus its side effects (each conditioned on the command's activity row). */
export async function prepareQuoteSend(quote: Quote, agentId: string, now: string): Promise<QuoteSendPieces> {
  // Freeze the printable document of the sent revision (kept if it was already frozen): only if the send applied.
  const content = quoteDocumentContent(quote, await agentNames(agentId), now);
  const environment = currentEnvironment().name;
  return {
    sets: ["sent_at = ?"],
    args: [now],
    guard: APPROVAL_GUARD,
    sideEffects: [
      (activityId) => moveOpportunityStatement({ opportunityId: quote.opportunityId, agentId, now, status: "contacted", from: ["detected", "analyzed"] }, activityId),
      (activityId) => quoteDocumentStatement({ quoteId: quote.id, agentId, content, environment }, { sql: ACTIVITY_EXISTS, args: [activityId] }),
    ],
  };
}

/**
 * Condition for inserting a send attempt: the quote is still at the version that passed the checks and the atomic
 * approval guard holds now. The final UPDATE re-checks both, so a race between the two is still refused.
 */
export function quoteSendableCondition(quote: Pick<Quote, "id" | "version">, agentId: string): { sql: string; args: Array<string | number> } {
  return {
    sql: `EXISTS (SELECT 1 FROM agent_quotes WHERE agent_quotes.id = ? AND agent_quotes.agent_id = ? AND agent_quotes.version = ? ${APPROVAL_GUARD})`,
    args: [quote.id, agentId, quote.version],
  };
}
