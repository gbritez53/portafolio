import type { APIRoute } from "astro";
import { noAgent, notFound } from "@/lib/server/agents/api";
import { quotePdfResponse } from "@/lib/server/agents/quote-pdf";

export const prerender = false;

/**
 * PDF of one of the agent's own quotes (frozen document of the revision; default: current). Another agent's quote
 * answers 404, like any missing one, so its existence is not revealed.
 */
export const GET: APIRoute = async ({ locals, url }) => {
  const agentId = locals.agentId;
  if (!agentId) return noAgent();
  return quotePdfResponse({ agentId }, url, () => notFound("El presupuesto"));
};
