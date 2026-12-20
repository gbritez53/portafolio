// Filtros, recuentos y agrupaciones de las vistas de Agentes (puros, sin React).
import { madridDayKey } from "@/lib/agents-admin/format";
import { ACTIVITY_ACTION_LABELS, type ActivityEntity, type ActivitySource, type AgentActivity, type Opportunity, type OpportunityStatus } from "@/types/agents";

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es").trim();

export function searchRecords<T>(rows: T[], query: string, fields: (row: T) => Array<string | null | undefined>): T[] {
  const needle = normalize(query);
  return needle ? rows.filter((row) => normalize(fields(row).join(" ")).includes(needle)) : rows;
}

/** Filtro por estado ("all" = todos) y busqueda en alias, servicio, canal, descripcion y notas. */
export function filterOpportunities(list: Opportunity[], status: OpportunityStatus | "all", query: string): Opportunity[] {
  const needle = normalize(query);
  return list.filter((item) => {
    if (status !== "all" && item.status !== status) return false;
    if (!needle) return true;
    return normalize([item.clientAlias, item.service, item.channel, item.description, item.notes].join(" ")).includes(needle);
  });
}

/** Recuento por clave (con 0 para las que no aparecen) mas el total en `all`, para las pastillas de filtro. */
export function countBy<T, K extends string>(rows: T[], keys: readonly K[], keyOf: (row: T) => K): Record<K | "all", number> {
  const counts = { all: rows.length } as Record<K | "all", number>;
  for (const key of keys) counts[key] = 0;
  for (const row of rows) {
    const key = keyOf(row);
    if (key in counts) counts[key] += 1;
  }
  return counts;
}

export interface ActivityDay {
  dayKey: string;
  entries: AgentActivity[];
}

/** Agrupa por dia de Madrid, del mas reciente al mas antiguo; dentro del dia, el orden del servidor (nuevo primero). */
export function groupActivityByDay(entries: AgentActivity[]): ActivityDay[] {
  const days = new Map<string, AgentActivity[]>();
  for (const entry of entries) {
    const key = madridDayKey(entry.createdAt);
    const list = days.get(key);
    if (list) list.push(entry);
    else days.set(key, [entry]);
  }
  return [...days.entries()]
    .sort(([first], [second]) => second.localeCompare(first))
    .map(([dayKey, list]) => ({ dayKey, entries: list }));
}

/** "Registrado por Dot" (lo declara el agente) frente a "Verificado por el servidor" (hecho comprobado). */
export function activitySourceLabel(source: ActivitySource, agentName: string): string {
  if (source === "server") return "Verificado por el servidor";
  return agentName ? `Registrado por ${agentName}` : "Registrado por el agente";
}

export const activityActionLabel = (action: string) => ACTIVITY_ACTION_LABELS[action] ?? action;

const ENTITY_LABELS: Record<ActivityEntity, string> = {
  agent: "Agente",
  session: "Sesión",
  opportunity: "Oportunidad",
  quote: "Presupuesto",
  order: "Pedido",
  deliverable: "Entregable",
  payment: "Cobro",
  intervention: "Intervención",
  instruction: "Instrucción",
  settings: "Configuración",
  expense: "Gasto",
};

export const activityEntityLabel = (entity: ActivityEntity) => ENTITY_LABELS[entity] ?? entity;

/** Bandeja de aprobaciones: la solicitud mas antigua primero. No muta la lista recibida. */
export function sortApprovalInbox<T extends { updatedAt: string }>(quotes: T[]): T[] {
  return [...quotes].sort((first, second) => first.updatedAt.localeCompare(second.updatedAt));
}
