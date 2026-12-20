// Engagements («encargos»): an order and its explicit extensions («ampliaciones»). Pure rules shared by the server
// (approval limit, linking) and the UI previews. Opportunities are never grouped by client name: only an explicit
// `parentOpportunityId` makes one opportunity part of another order. Links are flat: the parent is always a root.
import { formatEuros } from "@/lib/agents/format";

export interface EngagementNode {
  id: string;
  /** Missing or null: independent order (rows created before the column existed stay like this). */
  parentOpportunityId?: string | null;
}

/** Root order of an opportunity: its parent when it is an extension, otherwise itself. */
export const engagementRootId = (opportunity: EngagementNode): string => opportunity.parentOpportunityId || opportunity.id;

/**
 * Quotes of the same engagement (root + extensions) as the candidate opportunity, of the same agent when known.
 * An opportunity missing from `opportunities` counts as its own order, as before extensions existed.
 */
export function engagementQuotes<Q extends { opportunityId: string; agentId?: string }>(
  candidate: { opportunityId: string; agentId?: string },
  quotes: Q[],
  opportunities: EngagementNode[],
): Q[] {
  const roots = new Map(opportunities.map((opportunity) => [opportunity.id, engagementRootId(opportunity)]));
  const rootOf = (opportunityId: string) => roots.get(opportunityId) ?? opportunityId;
  const root = rootOf(candidate.opportunityId);
  return quotes.filter((quote) => rootOf(quote.opportunityId) === root && (candidate.agentId === undefined || quote.agentId === candidate.agentId));
}

export type ParentLink = { ok: true; parentId: string | null } | { ok: false; status: 400 | 404 | 409; code: string; error: string };

/**
 * Validates the parent requested for `childId` against the opportunities of the same agent and returns the id to
 * store: the requested order's root (so there are never chains or cycles), or null for an independent order.
 */
export function resolveParentLink(input: { childId: string; requestedParentId: string | null; opportunities: EngagementNode[] }): ParentLink {
  const { childId, requestedParentId, opportunities } = input;
  if (requestedParentId === null) return { ok: true, parentId: null };
  if (requestedParentId === childId) return { ok: false, status: 400, code: "invalid_input", error: "Una oportunidad no puede ser ampliación de sí misma." };
  const parent = opportunities.find((opportunity) => opportunity.id === requestedParentId);
  if (!parent) return { ok: false, status: 404, code: "not_found", error: "La oportunidad principal no existe o no está asignada a tu agente." };
  if (opportunities.some((opportunity) => opportunity.parentOpportunityId === childId)) {
    return { ok: false, status: 409, code: "invalid_state", error: "Esta oportunidad ya tiene ampliaciones registradas: no puede ser a su vez ampliación de otro encargo." };
  }
  return { ok: true, parentId: engagementRootId(parent) };
}

/** How an order is named in the activity: client and service of the root opportunity. */
export const engagementLabel = (opportunity: { clientAlias: string; service: string }): string =>
  `${opportunity.clientAlias}${opportunity.service ? ` · ${opportunity.service}` : ""}`;

/** Short fixed explanation of the agent's autonomy, built from the configured approval threshold. */
export function autonomyExplanation(thresholdCents: number): string {
  const limit = formatEuros(thresholdCents);
  return `Puedes decidir y enviar presupuestos por debajo de ${limit} acumulados por encargo. `
    + `Desde ${limit} acumulados por el mismo encargo (incluidas sus ampliaciones) necesitas la aprobación de Gabriel antes de enviarlos.`;
}
