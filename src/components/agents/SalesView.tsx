import { Info, Wallet } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { Badge, EmptyState, Panel, ResourceView, SimulatedBlock, Stat, type Tone } from "@/components/agents/ui";
import { PaymentOriginBadge } from "@/components/agents/payments-ui";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { getSales } from "@/lib/agents-admin-api";
import { formatCents, formatDateTime } from "@/lib/agents-admin/format";
import { BILLING_STATUS_LABELS, type AgentSale, type BillingStatus, type SalesTotals } from "@/types/agents";

const billingTone: Record<BillingStatus, Tone> = { not_collected: "danger", ready_for_draft: "warning", draft_prepared: "success" };

export function SalesView({ admin }: AgentsViewProps) {
  const sales = useAgentsResource(admin.enabled, getSales, `sales:${admin.revision}`, admin.handleError);

  return (
    <ResourceView resource={sales} isEmpty={() => false} empty={null}>
      {(report) => (
        <div className="space-y-4">
          <Panel title="Ventas reales" description="Solo cobros reales confirmados, descontando devoluciones." id="agents-sales-real">
            <TotalsGrid totals={report.real.totals} />
            {report.real.totals.taxBaseCents === null && (
              <p className="mt-3 flex items-start gap-2 text-xs text-[var(--muted-strong)]">
                <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> La base imponible y el IVA no se muestran porque no están determinados. Configura el tipo de IVA del agente para calcularlos; no se inventan importes fiscales.
              </p>
            )}
            <div className="mt-4">
              {report.real.sales.length === 0
                ? <EmptyState icon={Wallet} title="Todavía no hay ventas reales">Aparecerán cuando confirmes el cobro real de un pedido.</EmptyState>
                : <SalesList sales={report.real.sales} />}
            </div>
          </Panel>

          <SimulatedBlock label={report.simulated.label}>
            <TotalsGrid totals={report.simulated.totals} />
            <div className="mt-4">
              {report.simulated.sales.length === 0
                ? <p className="text-sm text-[var(--muted-strong)]">No hay ventas simuladas.</p>
                : <SalesList sales={report.simulated.sales} />}
            </div>
          </SimulatedBlock>

          {report.note && <p className="flex items-start gap-2 px-1 text-xs text-[var(--muted-strong)]"><Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> {report.note}</p>}
        </div>
      )}
    </ResourceView>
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

function SalesList({ sales }: { sales: AgentSale[] }) {
  return (
    <ul className="space-y-2.5">
      {sales.map((sale) => (
        <li key={sale.orderId} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-extrabold text-[var(--ink)]">{sale.orderCode} · {sale.clientName}</p>
              <p className="text-xs text-[var(--muted-strong)]">{sale.service} · {sale.quoteNumber} · {sale.agentName} · Cobrado {formatDateTime(sale.paidAt)}</p>
              {sale.paymentRef && <p className="break-all text-xs text-[var(--muted-strong)]">Referencia del pago: <span className="font-mono">{sale.paymentRef}</span></p>}
            </div>
            <span className="flex flex-wrap gap-1.5">
              {sale.paymentOrigin && <PaymentOriginBadge origin={sale.paymentOrigin} />}
              {sale.sandbox && <Badge tone="simulated">Pedido de prueba</Badge>}
              <Badge tone={billingTone[sale.billingStatus]}>{BILLING_STATUS_LABELS[sale.billingStatus]}</Badge>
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
