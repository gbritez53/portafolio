import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OrdersView } from "@/components/agents/OrdersView";
import { QuotesView } from "@/components/agents/QuotesView";
import { ActivityView } from "@/components/agents/ActivityView";
import { SalesView } from "@/components/agents/SalesView";
import { OpportunitiesView } from "@/components/agents/OpportunitiesView";
import { searchRecords } from "@/lib/agents-admin/filters";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";

const records = vi.hoisted(() => ({} as Record<string, unknown>));
vi.mock("@/hooks/useAgentsAdmin", () => ({
  useAgentsResource: (_enabled: boolean, _get: unknown, key: string) => ({ data: records[key.split(":")[0]] ?? [], loading: false, error: "" }),
}));

const render = (view: React.ComponentType<AgentsViewProps>, environment = "preview") => renderToStaticMarkup(createElement(view, {
  admin: { enabled: true, revision: 1, overview: { data: { tabCounts: { activity: 350 } } } },
  agents: [], agentNames: { a: "Vera" }, environment,
} as unknown as AgentsViewProps));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const order = {
  id: "o", clientName: "Café Oliva", service: "Carta A4", code: "PED-12", amountCents: 1500, payments: [], checkouts: [],
  workStatus: "delivered", paymentStatus: "paid", progressPercent: 100, deliveredAt: "2026-06-02T12:00:00Z", dueOn: "2026-06-07", sandbox: true,
};

describe("Agent lists", () => {
  it("finds clients and references regardless of accents or case", () => {
    const list = [order, { ...order, clientName: "Nova Market", code: "PED-23" }];
    const fields = (item: typeof order) => [item.clientName, item.code];
    expect(searchRecords(list, " CAFE ", fields)).toEqual([order]);
    expect(searchRecords(list, "ped-23", fields)).toEqual([list[1]]);
    expect(searchRecords(list, "", fields)).toEqual(list);
  });

  it("distinguishes work and collection filters and shows the actual delivery", () => {
    records.orders = [order];
    const markup = render(OrdersView);
    expect(markup).toContain("Buscar pedidos");
    expect(markup).toContain("Estado del trabajo");
    expect(markup).toContain("Estado del cobro");
    expect(text(markup)).toContain("Entregado el 2 jun");
    expect(text(markup)).not.toContain("Siguiente");
  });

  it("calls out processing and avoids suggesting a real handoff in test mode", () => {
    const ready = { ...order, workStatus: "ready", deliveredAt: null };
    records.orders = [{ ...ready, paymentStatus: "unpaid" }];
    expect(text(render(OrdersView)).split("Café Oliva").at(-1)?.match(/Pendiente de cobro/g)).toHaveLength(1);
    records.orders = [{ ...ready, paymentStatus: "unpaid", checkouts: [{ state: "processing" }] }];
    expect(render(OrdersView)).toContain("Stripe está procesando el pago");
    records.orders = [ready];
    expect(render(OrdersView)).toContain("Registrar entrega de prueba");
    records.orders = [{ ...ready, sandbox: false }];
    expect(render(OrdersView)).toContain("Entregar al cliente");
  });

  it("avoids a second approval request on an approved quote", () => {
    records.quotes = [{ id: "q", number: "P-42", clientName: "Café Oliva", revision: 1, status: "approved", approvalRequired: true,
      approvalState: "approved", items: [{ description: "Carta de precios" }], sends: [], totalCents: 12000,
      createdAt: "2026-06-01T10:00:00Z", deliveryDays: 2, revisionsIncluded: 1 }];
    const markup = render(QuotesView);
    expect(markup).toContain("Buscar presupuestos");
    expect(markup).toContain("Preparado para enviar");
    expect(markup).not.toContain("Requiere aprobación");
    expect(markup).not.toContain("Bandeja de aprobaciones");
  });

  it("makes the activity history limit and search visible", () => {
    const markup = render(ActivityView);
    expect(markup).toContain("Buscar en actividad");
    expect(markup).toContain("Últimos 250");
  });

  it("labels the opportunity filter and separates test sales from real figures", () => {
    expect(render(OpportunitiesView)).toContain("Estado de la oportunidad");
    const totals = { collectedCents: 0, taxBaseCents: null, vatCents: null, commissionsCents: 0, expensesCents: 0, marginCents: 0 };
    records.sales = { real: { sales: [], totals }, simulated: { sales: [], totals, label: "Datos de prueba" } };
    const markup = render(SalesView);
    expect(markup.indexOf("Datos de prueba")).toBeGreaterThan(0);
    expect(markup.indexOf("Datos de prueba")).toBeLessThan(markup.indexOf("Cobros reales"));
    const production = render(SalesView, "production");
    expect(production.indexOf("Cobros reales")).toBeLessThan(production.indexOf("Datos de prueba"));
    expect(markup).toContain("Más filtros");
  });
});
