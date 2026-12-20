// Per-agent workload for the compact Resumen cards. Pure; reads only what the server already returned.
import type { Opportunity, Order } from "@/types/agents";

export interface AgentWorkload {
  /** Orders not yet delivered nor cancelled (pending, in progress or ready). */
  pending: number;
  /** Most recently updated order in progress: the job the server last saw moving. null when none. */
  current: Order | null;
}

const OPEN_WORK = new Set<Order["workStatus"]>(["pending", "in_progress", "ready"]);

export function agentWorkload(orders: Order[]): Record<string, AgentWorkload> {
  const result: Record<string, AgentWorkload> = {};
  for (const item of orders) {
    const load = (result[item.agentId] ??= { pending: 0, current: null });
    if (OPEN_WORK.has(item.workStatus)) load.pending += 1;
    if (item.workStatus === "in_progress" && (!load.current || item.updatedAt > load.current.updatedAt)) load.current = item;
  }
  return result;
}

export const openOpportunities = (list: Opportunity[]) => list.filter((item) => item.status !== "converted" && item.status !== "discarded").length;
