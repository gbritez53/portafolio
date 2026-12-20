import type { APIRoute } from "astro";
import { ownerNotFound, requireOwner } from "@/lib/server/agents/owner";
import { quotePdfResponse } from "@/lib/server/agents/quote-pdf";

export const prerender = false;

/** Owner only: PDF of any agent's quote (frozen document of the revision; default: current). */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  return quotePdfResponse({ allAgents: true }, url, () => ownerNotFound("El presupuesto"));
};
