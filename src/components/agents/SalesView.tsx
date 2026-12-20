import { useId, useMemo, useState } from "react";
import { FilterX, Info, Wallet } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { Disclosure } from "@/components/agents/compact";
import { Badge, EmptyState, Panel, ResourceView, SimulatedBlock, smallButtonClass, Stat, type Tone } from "@/components/agents/ui";
import { PaymentOriginBadge } from "@/components/agents/payments-ui";
import { ListFilter } from "@/components/agents/ListTools";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { getSales, listOrders } from "@/lib/agents-admin-api";
import { formatCents, formatDateTime } from "@/lib/agents-admin/format";
import { countBy } from "@/lib/agents-admin/filters";
import {
  buildSalesRows,
  EMPTY_SALES_FILTERS,
  filterSalesRows,
  groupTotals,
  REAL_GROUPS,
  SALES_GROUP_LABELS,
  SALES_GROUPS,
  SALES_PERIOD_LABELS,
  salesAgentOptions,
  salesClientOptions,
  TEST_GROUPS,
  type PendingOrder,
  type SalesFilters,
  type SalesGroup,
  type SalesPeriod,
  type SalesRow,
} from "@/lib/agents-admin/sales-view";
import { BILLING_STATUS_LABELS, type AgentSale, type BillingStatus, type SalesReport, type SalesTotals } from "@/types/agents";

const billingTone: Record<BillingStatus, Tone> = { not_collected: "danger", ready_for_draft: "warning", draft_prepared: "success" };
const PERIODS: SalesPeriod[] = ["all", "this_month", "last_month", "this_year"];
const BILLING_STATUSES: BillingStatus[] = ["not_collected", "ready_for_draft", "draft_prepared"];

export function SalesView({ admin, agentNames, environment }: AgentsViewProps) {
  const sales = useAgentsResource(admin.enabled, getSales, `sales:${admin.revision}`, admin.handleError);
  // Unpaid orders give «Pendientes de cobro»: same orders endpoint as Pedidos, nothing new on the server.
  const orders = useAgentsResource(admin.enabled, (signal) => listOrders({}, signal), `sales-orders:${admin.revision}`, admin.handleError);

  return (
    <ResourceView resource={sales} isEmpty={() => false} empty={null}>
      {(report) => <SalesReportView testFirst={environment !== "production"} report={report} orders={orders.data ?? []} agentNames={agentNames} />}
    </ResourceView>
  );
}

function SalesReportView({ report, orders, agentNames, testFirst }: { testFirst: boolean; report: SalesReport; orders: PendingOrder[]; agentNames: Record<string, string> }) {
  const [filters, setFilters] = useState<SalesFilters>(EMPTY_SALES_FILTERS);
  const rows = useMemo(() => buildSalesRows(report, orders), [report, orders]);
  const visible = useMemo(() => filterSalesRows(rows, filters), [rows, filters]);
  const allTotals = useMemo(() => groupTotals(rows), [rows]);
  const groupCounts = useMemo(() => countBy(rows, SALES_GROUPS, (row) => row.group), [rows]);
  const byGroup = (group: SalesGroup) => visible.filter((row) => row.group === group);
  const set = <K extends keyof SalesFilters>(key: K, value: SalesFilters[K]) => setFilters((current) => ({ ...current, [key]: value }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_SALES_FILTERS);
  const realGroups = REAL_GROUPS.filter((group) => byGroup(group).length > 0);
  const testGroups = TEST_GROUPS.filter((group) => byGroup(group).length > 0);

  const realPanel = (
    <Panel title="Ventas reales" description="Cobros confirmados, descontando devoluciones." id="agents-sales-real">
      <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        <Stat label="Cobros reales" value={formatCents(report.real.totals.collectedCents)} hint={`${allTotals.real.count + allTotals.refunds.count} ventas`} />
        <Stat label="Pendiente de cobro" value={formatCents(allTotals.pending.amountCents)} hint={`${allTotals.pending.count} pedidos reales`} />
        <Stat label="Margen estimado" value={formatCents(report.real.totals.marginCents)} />
      </dl>
      <Disclosure summary="Comisiones y beneficio" className="mt-3">
        <TotalsGrid totals={report.real.totals} />
        {report.real.totals.taxBaseCents === null && (
          <p className="flex items-start gap-2 text-xs text-[var(--muted-strong)]">
            <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> Configura el tipo de IVA del agente para ver la base imponible y el IVA.
          </p>
        )}
      </Disclosure>
      <div className="mt-4 space-y-4">
        {rows.every((row) => !REAL_GROUPS.includes(row.group))
          ? <EmptyState icon={Wallet} title="Todavía no hay ventas reales">Aparecerán cuando confirmes el cobro real de un pedido.</EmptyState>
          : realGroups.length === 0
            ? <p className="text-sm text-[var(--muted-strong)]">Ninguna operación real coincide con los filtros.</p>
            : realGroups.map((group) => <GroupTable key={group} group={group} rows={byGroup(group)} agentNames={agentNames} />)}
      </div>
    </Panel>
  );
  const testPanel = (
    <SimulatedBlock label={report.simulated.label}>
      <dl className="grid grid-cols-2 gap-2.5">
        <Stat label="Cobrado en pruebas" value={formatCents(report.simulated.totals.collectedCents)} />
        <Stat label="Pendiente en pruebas" value={formatCents(allTotals.pending_test.amountCents)} />
      </dl>
      <Disclosure summary="Ver desglose de prueba" className="mt-3">
        <TotalsGrid totals={report.simulated.totals} />
      </Disclosure>
      <div className="mt-4 space-y-4">
        {rows.every((row) => !TEST_GROUPS.includes(row.group))
          ? <p className="text-sm text-[var(--muted-strong)]">No hay ventas simuladas.</p>
          : testGroups.length === 0
            ? <p className="text-sm text-[var(--muted-strong)]">Ninguna operación de prueba coincide con los filtros.</p>
            : testGroups.map((group) => <GroupTable key={group} group={group} rows={byGroup(group)} agentNames={agentNames} />)}
      </div>
    </SimulatedBlock>
  );

  return (
    <div className="space-y-4">
      <Panel title="Ventas">
        <SalesFiltersBar rows={rows} filters={filters} counts={groupCounts} agentNames={agentNames} onChange={set} />
        {filtered && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--muted-strong)]">
            <span role="status">{visible.length} de {rows.length} operaciones. Los totales generales se mantienen.</span>
            <button type="button" onClick={() => setFilters(EMPTY_SALES_FILTERS)} className={smallButtonClass}><FilterX aria-hidden="true" className="size-4" /> Quitar filtros</button>
          </div>
        )}
      </Panel>
      {testFirst ? testPanel : realPanel}
      {testFirst ? realPanel : testPanel}

      {report.note && <p className="flex items-start gap-2 px-1 text-xs text-[var(--muted-strong)]"><Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> {report.note}</p>}
    </div>
  );
}

function SalesFiltersBar({ rows, filters, counts, agentNames, onChange }: {
  rows: SalesRow[];
  filters: SalesFilters;
  counts: Record<SalesGroup | "all", number>;
  agentNames: Record<string, string>;
  onChange: <K extends keyof SalesFilters>(key: K, value: SalesFilters[K]) => void;
}) {
  const clients = salesClientOptions(rows);
  const agents = salesAgentOptions(rows, agentNames);
  const extraFilters = [filters.client, filters.agentId, filters.status !== "all"].filter(Boolean).length;
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <ListFilter<SalesPeriod> label="Periodo" value={filters.period} onChange={(value) => onChange("period", value)} options={PERIODS.map((period) => ({ id: period, label: SALES_PERIOD_LABELS[period] }))} />
        <ListFilter<SalesGroup | "all">
          label="Tipo de operación"
          value={filters.group}
          onChange={(value) => onChange("group", value)}
          options={[
            { id: "all", label: "Todas", count: counts.all },
            ...SALES_GROUPS.filter((group) => counts[group] > 0 || filters.group === group).map((group) => ({ id: group, label: SALES_GROUP_LABELS[group], count: counts[group] })),
          ]}
        />
      </div>
      <Disclosure summary="Más filtros" meta={extraFilters ? `${extraFilters} activos` : "Cliente, agente y factura"}>
        <div className="grid gap-2 sm:grid-cols-3">
          <ListFilter label="Cliente" value={filters.client} onChange={(value) => onChange("client", value)}
            options={[{ id: "", label: "Todos" }, ...clients.map((client) => ({ id: client, label: client }))]} />
          <ListFilter label="Agente" value={filters.agentId} onChange={(value) => onChange("agentId", value)}
            options={[{ id: "", label: "Todos" }, ...agents]} />
          <ListFilter<BillingStatus | "all"> label="Estado de facturación" value={filters.status} onChange={(value) => onChange("status", value)}
            options={[{ id: "all", label: "Todos" }, ...BILLING_STATUSES.map((status) => ({ id: status, label: BILLING_STATUS_LABELS[status] }))]} />
        </div>
      </Disclosure>
    </div>
  );
}

/** One group (never mixed with another): readable table with right-aligned amounts and its own total. */
function GroupTable({ group, rows, agentNames }: { group: SalesGroup; rows: SalesRow[]; agentNames: Record<string, string> }) {
  const headingId = useId();
  const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
  const pending = group === "pending" || group === "pending_test";
  const sales = rows.flatMap((row) => (row.sale ? [row.sale] : []));
  const agentOf = (row: SalesRow) => agentNames[row.agentId] || row.agentName || "—";

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={headingId} className="text-sm font-extrabold text-[var(--ink)]">{SALES_GROUP_LABELS[group]}</h3>
        <span className="text-xs font-bold text-[var(--muted-strong)]">{rows.length} {rows.length === 1 ? "operación" : "operaciones"}</span>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{SALES_GROUP_LABELS[group]}</caption>
          <thead className="bg-[var(--surface-soft)] text-[11px] uppercase tracking-[0.1em] text-[var(--muted-strong)]">
            <tr>
              <th scope="col" className="hidden px-3 py-2 font-extrabold sm:table-cell">{pending ? "Creado" : "Cobrado"}</th>
              <th scope="col" className="px-3 py-2 font-extrabold">Operación</th>
              <th scope="col" className="hidden px-3 py-2 font-extrabold md:table-cell">Agente</th>
              <th scope="col" className="hidden px-3 py-2 font-extrabold sm:table-cell">Estado</th>
              <th scope="col" className="px-3 py-2 text-right font-extrabold">{pending ? "Por cobrar" : "Importe"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-[var(--line)] align-top">
                <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums text-[var(--muted-strong)] sm:table-cell">{formatDateTime(row.date)}</td>
                <td className="min-w-0 px-3 py-2.5">
                  <span className="block font-extrabold text-[var(--ink)]">{row.orderCode} · {row.clientName}</span>
                  <span className="block text-xs text-[var(--muted-strong)]">
                    {row.service || "Servicio sin especificar"}
                    <span className="md:hidden"> · {agentOf(row)}</span>
                    <span className="sm:hidden"> · {formatDateTime(row.date)} · {BILLING_STATUS_LABELS[row.billingStatus]}</span>
                  </span>
                </td>
                <td className="hidden px-3 py-2.5 text-[var(--ink)] md:table-cell">{agentOf(row)}</td>
                <td className="hidden px-3 py-2.5 sm:table-cell">
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone={billingTone[row.billingStatus]}>{BILLING_STATUS_LABELS[row.billingStatus]}</Badge>
                    {row.sale?.paymentOrigin && group !== "stripe_test" && group !== "internal_simulation" && <PaymentOriginBadge origin={row.sale.paymentOrigin} />}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-extrabold tabular-nums text-[var(--ink)]">{formatCents(row.amountCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-[var(--line)] bg-[var(--surface-soft)]">
              <th scope="row" colSpan={1} className="px-3 py-2 text-left text-xs font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)] sm:hidden">Total</th>
              <th scope="row" colSpan={3} className="hidden px-3 py-2 text-right text-xs font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)] sm:table-cell md:hidden">Total</th>
              <th scope="row" colSpan={4} className="hidden px-3 py-2 text-right text-xs font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)] md:table-cell">Total</th>
              <td className="whitespace-nowrap px-3 py-2 text-right font-extrabold tabular-nums text-[var(--ink)]">{formatCents(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {sales.length > 0 && (
        <Disclosure summary="Desglose por venta" meta="Comisiones, gastos y margen">
          <SalesBreakdown sales={sales} agentNames={agentNames} />
        </Disclosure>
      )}
    </section>
  );
}

/** Base e IVA solo aparecen cuando el servidor los da (tipo de IVA conocido). */
function TotalsGrid({ totals }: { totals: SalesTotals }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
      <Stat label="Total cobrado" value={formatCents(totals.collectedCents)} />
      {totals.taxBaseCents !== null && <Stat label="Base imponible" value={formatCents(totals.taxBaseCents)} />}
      {totals.vatCents !== null && <Stat label="IVA" value={formatCents(totals.vatCents)} />}
      <Stat label="Comisiones" value={formatCents(totals.commissionsCents)} />
      {totals.stripeFeesCents > 0 && <Stat label="Comisiones de Stripe" value={formatCents(totals.stripeFeesCents)} />}
      <Stat label="Gastos asociados" value={formatCents(totals.expensesCents)} />
      <Stat label="Margen estimado" value={formatCents(totals.marginCents)} />
    </dl>
  );
}

function SalesBreakdown({ sales, agentNames }: { sales: AgentSale[]; agentNames: Record<string, string> }) {
  return (
    <ul className="space-y-2.5">
      {sales.map((sale) => (
        <li key={sale.orderId} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-extrabold text-[var(--ink)]">{sale.orderCode} · {sale.clientName}</p>
              <p className="text-xs text-[var(--muted-strong)]">{sale.service} · {sale.quoteNumber} · {agentNames[sale.agentId] || sale.agentName} · Cobrado {formatDateTime(sale.paidAt)}</p>
              {sale.paymentRef && <p className="break-all text-xs text-[var(--muted-strong)]">Referencia del pago: <span className="font-mono">{sale.paymentRef}</span></p>}
            </div>
            <span className="flex flex-wrap gap-1.5">
              {sale.paymentOrigin && <PaymentOriginBadge origin={sale.paymentOrigin} />}
              {sale.sandbox && <Badge tone="simulated">Pedido de prueba</Badge>}
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-6">
            <Figure label="Cobrado" value={formatCents(sale.collectedCents)} />
            {sale.taxBaseCents !== null && <Figure label="Base imponible" value={formatCents(sale.taxBaseCents)} />}
            {sale.vatCents !== null && <Figure label="IVA" value={formatCents(sale.vatCents)} />}
            <Figure label="Comisiones" value={formatCents(sale.commissionsCents)} />
            {sale.stripeFeeCents !== null && <Figure label="Comisión de Stripe" value={formatCents(sale.stripeFeeCents)} />}
            <Figure label="Gastos" value={formatCents(sale.expensesCents)} />
            <Figure label="Margen" value={formatCents(sale.marginCents)} />
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
      <dd className="font-bold tabular-nums text-[var(--ink)]">{value}</dd>
    </div>
  );
}
