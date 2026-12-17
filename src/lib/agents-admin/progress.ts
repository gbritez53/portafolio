import type { AgentMetrics } from "@/types/agents";

export interface GoalProgress {
  /** 0..100 (entero hacia abajo, como el servidor); null si no hay objetivo. */
  percent: number | null;
  collectedCents: number;
  goalCents: number;
  remainingCents: number;
  reached: boolean;
}

/**
 * Progreso hacia el objetivo: solo con `collectedCents`, que el servidor calcula con cobros reales
 * confirmados menos devoluciones. Los importes simulados nunca entran aqui.
 */
export function goalProgress(metrics: Pick<AgentMetrics, "collectedCents" | "goalCents">): GoalProgress {
  const { collectedCents, goalCents } = metrics;
  if (goalCents <= 0) return { percent: null, collectedCents, goalCents, remainingCents: 0, reached: false };
  const percent = Math.max(0, Math.min(100, Math.floor((collectedCents * 100) / goalCents)));
  return {
    percent,
    collectedCents,
    goalCents,
    remainingCents: Math.max(0, goalCents - collectedCents),
    reached: collectedCents >= goalCents,
  };
}
