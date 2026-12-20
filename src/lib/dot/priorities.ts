// Prioridades del espacio /dot: recuentos de lo que pide atencion, calculados solo con los datos ya cargados.
import type { AgentIntervention, Order, Quote, QuoteStatus } from "@/types/agents";

export type PriorityId = "approvals" | "ready_to_send" | "changes_requested" | "active_orders" | "open_interventions";
export type PriorityTone = "warning" | "success" | "accent" | "neutral";

export interface PriorityItem {
  id: PriorityId;
  label: string;
  count: number;
  /** Ancla de la pagina donde esta el trabajo. */
  href: string;
  tone: PriorityTone;
}

/** Un solo presupuesto: su tarjeta; varios: la lista de presupuestos. */
const quoteHref = (matches: Quote[]) => (matches.length === 1 ? `#presupuesto-${matches[0].id}` : "#presupuestos-lista");

export function dotPriorities({ quotes, orders, interventions }: {
  quotes: Quote[];
  orders: Order[];
  interventions: AgentIntervention[];
}): PriorityItem[] {
  const withStatus = (status: QuoteStatus) => quotes.filter((quote) => quote.status === status);
  const approved = withStatus("approved");
  const changes = withStatus("changes_requested");
  const items: PriorityItem[] = [
    { id: "approvals", label: "Aprobaciones pendientes", count: withStatus("pending_approval").length, href: "#aprobaciones", tone: "warning" },
    { id: "ready_to_send", label: "Aprobados, listos para enviar", count: approved.length, href: quoteHref(approved), tone: "success" },
    { id: "changes_requested", label: "Cambios pedidos por Gabriel", count: changes.length, href: quoteHref(changes), tone: "warning" },
    {
      id: "active_orders", label: "Pedidos activos",
      count: orders.filter((order) => order.workStatus !== "delivered" && order.workStatus !== "cancelled").length, href: "#pedidos", tone: "accent",
    },
    {
      id: "open_interventions", label: "Intervenciones abiertas",
      count: interventions.filter((intervention) => intervention.status === "open").length, href: "#intervenciones-lista", tone: "neutral",
    },
  ];
  return items.filter((item) => item.count > 0);
}
