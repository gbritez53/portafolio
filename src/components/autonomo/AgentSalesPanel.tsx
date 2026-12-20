import { useEffect, useState } from "react";
import { FilePen, FlaskConical, LoaderCircle, Lock, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { DraftForm } from "@/components/autonomo/agent-sales/DraftForm";
import { counterpartyLabels } from "@/components/autonomo/InvoiceForm";
import { Toast } from "@/components/passwords/Toast";
import { invoiceAmounts } from "@/lib/autonomo/invoice";
import { formatAmount } from "@/lib/finance/money";
import { formatShortDate, toDateKey } from "@/lib/dates";
import type { AgentSalesController, DecodedDraft, SaveDraftResult } from "@/hooks/useAgentSales";
import { BILLING_STATUS_LABELS, type AgentSale, type BillingStatus, type SalesTotals } from "@/types/agents";

const sectionTitleClass = "text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--muted-strong)]";
const listClass = "divide-y divide-[var(--line)] overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--surface)]";
const smallButtonClass = "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--line)] px-3 text-xs font-extrabold text-[var(--ink)] transition hover:bg-[var(--surface-muted)] disabled:opacity-60";

const billingTone: Record<BillingStatus, string> = {
  not_collected: "bg-[var(--surface-muted)] text-[var(--muted-strong)]",
  ready_for_draft: "bg-[var(--warning-soft)] text-[var(--warning-text)]",
  draft_prepared: "bg-[var(--success-soft)] text-[var(--success-text)]",
};

const paidDate = (paidAt: string | null) => (paidAt && !Number.isNaN(Date.parse(paidAt)) ? formatShortDate(toDateKey(new Date(paidAt))) : null);

// Vista "Ventas de agentes" de Autonomo: ventas cobradas (del servidor) y borradores privados (descifrados aqui).
export function AgentSalesPanel({ sales }: { sales: AgentSalesController }) {
  const [selling, setSelling] = useState<AgentSale | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [toast, setToast] = useState("");
  const { load, ready, loading, error } = sales;

  // Se carga al abrir la vista (y otra vez si la sesion de la boveda cambia y limpia lo descifrado).
  useEffect(() => {
    if (!ready && !loading && !error) void load();
  }, [load, ready, loading, error]);

  useEffect(() => {
    if (!toast) return;
    const timeoutId = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const showDraft = (draftId: string) => {
    setHighlightId(draftId);
    window.setTimeout(() => document.getElementById(`draft-${draftId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };

  const onSaved = (result: SaveDraftResult) => {
    setSelling(null);
    if (result.status === "saved") {
      setToast("Borrador guardado");
      showDraft(result.draft.id);
    } else {
      setToast("Esta venta ya estaba importada");
      showDraft(result.draftId);
    }
  };

  const remove = async (draft: DecodedDraft) => {
    if (confirmId !== draft.id) return setConfirmId(draft.id);
    setActionError("");
    setBusyId(draft.id);
    try {
      await sales.deleteDraft(draft.id);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "No se pudo borrar el borrador.");
    } finally {
      setBusyId(null);
      setConfirmId(null);
    }
  };

  if (sales.denied) {
    return (
      <section aria-labelledby="agent-sales-title" className="rounded-[22px] border border-dashed border-[var(--line)] px-5 py-8 text-center">
        <ShieldAlert aria-hidden="true" className="mx-auto size-6 text-[var(--muted-strong)]" />
        <h2 id="agent-sales-title" className="mt-2 text-base font-extrabold text-[var(--ink)]">Ventas de agentes no disponibles</h2>
        <p className="mx-auto mt-1 max-w-md text-sm font-bold text-[var(--muted-strong)]">{sales.denied.message}</p>
        {sales.denied.userId && (
          <p className="mx-auto mt-3 max-w-md text-xs text-[var(--muted-strong)]">
            Tu id de bóveda es <code className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[var(--ink)]">{sales.denied.userId}</code>. Configúralo como <code className="font-mono">AGENTS_OWNER_USER_ID</code> en el servidor si eres el propietario.
          </p>
        )}
        <p className="mt-3 text-xs text-[var(--muted)]">Tus facturas e impuestos de Autónomo siguen funcionando igual.</p>
      </section>
    );
  }

  if (!sales.ready) {
    return (
      <div className="grid place-items-center py-16 text-[var(--ink)]">
        {sales.error ? (
          <>
            <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-bold text-[var(--danger-text)]">{sales.error}</p>
            <button type="button" onClick={() => void load()} className={`${smallButtonClass} mt-3`}><RefreshCw aria-hidden="true" className="size-3.5" /> Reintentar</button>
          </>
        ) : (
          <>
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            <p className="mt-3 text-sm font-bold">Cargando ventas de agentes…</p>
          </>
        )}
      </div>
    );
  }

  const report = sales.report;
  const saleRow = (sale: AgentSale) => {
    const paid = paidDate(sale.paidAt);
    return (
      <li key={sale.orderId} id={`sale-${sale.orderId}`} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <p className="truncate text-sm font-extrabold text-[var(--ink)]">
            {sale.clientName} <span className="font-bold text-[var(--muted-strong)]">· {sale.service}</span>
            {sale.sandbox && <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--line-strong)] px-2 py-0.5 text-[11px] font-bold text-[var(--muted-strong)]"><FlaskConical aria-hidden="true" className="size-3" /> Pedido de prueba</span>}
          </p>
          <p className="text-xs text-[var(--muted-strong)]">
            {sale.orderCode} · {sale.quoteNumber} · {sale.agentName}{paid && ` · Cobrado el ${paid}`}
          </p>
          {sale.paymentRef && <p className="break-all text-xs text-[var(--muted-strong)]">Referencia del pago: <span className="font-mono">{sale.paymentRef}</span></p>}
          <p className="mt-1 text-xs tabular-nums text-[var(--muted-strong)]">
            {sale.taxBaseCents !== null && sale.vatCents !== null && <>Base {formatAmount(sale.taxBaseCents)} · IVA {formatAmount(sale.vatCents)} · </>}
            Comisiones {formatAmount(sale.commissionsCents)} · {sale.stripeFeeCents != null && <>Comisión de Stripe {formatAmount(sale.stripeFeeCents)} · </>}Gastos {formatAmount(sale.expensesCents)} · Margen <b className="text-[var(--ink)]">{formatAmount(sale.marginCents)}</b>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <span className="text-sm font-extrabold tabular-nums text-[var(--success-text)]">{formatAmount(sale.collectedCents)}</span>
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${billingTone[sale.billingStatus]}`}>{BILLING_STATUS_LABELS[sale.billingStatus]}</span>
          {sale.billingStatus === "ready_for_draft" && (
            <button type="button" onClick={() => setSelling(sale)} className={smallButtonClass}>
              <FilePen aria-hidden="true" className="size-3.5" /> Preparar borrador de factura
            </button>
          )}
          {sale.billingStatus === "draft_prepared" && sale.draftId && (
            <button type="button" onClick={() => showDraft(sale.draftId!)} className={smallButtonClass}>Ver borrador</button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="agent-sales-title" className="text-lg font-extrabold tracking-[-0.02em] text-[var(--ink)]">Ventas de agentes</h2>
        <button type="button" onClick={() => void load()} disabled={sales.loading} className={smallButtonClass}>
          {sales.loading ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <RefreshCw aria-hidden="true" className="size-3.5" />} Actualizar
        </button>
      </div>

      <p className="flex gap-2 rounded-2xl bg-[var(--surface-muted)] px-4 py-3 text-sm font-bold text-[var(--muted-strong)]">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>Los borradores son privados y se cifran con tu bóveda. No son facturas oficiales ni cuentan en el 303 ni en el 130. Convertir un borrador en una factura emitida es un paso manual (fuera de esta versión): emítela con tu generador y regístrala en Facturas.</span>
      </p>

      {(sales.error || actionError) && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-bold text-[var(--danger-text)]">{actionError || sales.error}</p>}

      {report && (
        <>
          <section aria-labelledby="agent-sales-real" className="space-y-2">
            <h3 id="agent-sales-real" className={sectionTitleClass}>Ventas reales cobradas</h3>
            <TotalsGrid totals={report.real.totals} />
            {report.real.sales.length === 0 ? (
              <p className="rounded-[22px] border border-dashed border-[var(--line)] px-5 py-8 text-center text-sm font-bold text-[var(--muted-strong)]">
                Todavía no hay ventas de agentes con cobro real confirmado.
              </p>
            ) : (
              <ul className={listClass}>{report.real.sales.map(saleRow)}</ul>
            )}
          </section>

          {report.simulated.sales.length > 0 && (
            <section aria-labelledby="agent-sales-simulated" className="space-y-2">
              <h3 id="agent-sales-simulated" className={`${sectionTitleClass} flex items-center gap-1.5`}><FlaskConical aria-hidden="true" className="size-3.5" /> Ventas de prueba</h3>
              <p className="rounded-xl bg-[var(--warning-soft)] px-3 py-2 text-xs font-bold text-[var(--warning-text)]">{report.simulated.label}</p>
              <TotalsGrid totals={report.simulated.totals} />
              <ul className={listClass}>{report.simulated.sales.map(saleRow)}</ul>
            </section>
          )}

          {report.note && <p className="text-xs text-[var(--muted-strong)]">{report.note}</p>}
        </>
      )}

      <section aria-labelledby="agent-sales-drafts" className="space-y-2">
        <h3 id="agent-sales-drafts" className={sectionTitleClass}>Borradores privados</h3>
        {sales.drafts.length === 0 ? (
          <p className="rounded-[22px] border border-dashed border-[var(--line)] px-5 py-8 text-center text-sm font-bold text-[var(--muted-strong)]">
            No hay borradores. Prepara uno desde una venta con cobro confirmado.
          </p>
        ) : (
          <ul className={listClass}>
            {sales.drafts.map((draft) => {
              const amounts = invoiceAmounts({ base: draft.base, vatRate: draft.vatRate, withholdingRate: 0 });
              const busy = busyId === draft.id;
              return (
                <li key={draft.id} id={`draft-${draft.id}`} className={`flex items-center gap-3 px-4 py-3 transition sm:px-5 ${highlightId === draft.id ? "bg-[var(--accent-soft)]" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold text-[var(--ink)]">
                      {draft.counterparty} <span className="font-bold text-[var(--muted-strong)]">· {draft.concept}</span>
                    </p>
                    <p className="text-xs text-[var(--muted-strong)]">
                      Borrador · no es una factura emitida · {formatShortDate(draft.date)} · {counterpartyLabels[draft.counterpartyType]}
                      {draft.orderCode && ` · ${draft.orderCode}`}{draft.simulated && " · Simulado"}{draft.note && ` · ${draft.note}`}
                    </p>
                  </div>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block text-sm font-extrabold text-[var(--ink)]">{formatAmount(amounts.total)}</span>
                    <span className="block text-xs text-[var(--muted-strong)]">Base {formatAmount(amounts.base)} · IVA {draft.vatRate}%</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void remove(draft)}
                    onBlur={() => setConfirmId((id) => (id === draft.id ? null : id))}
                    disabled={busy}
                    aria-label={confirmId === draft.id ? `Confirmar borrar el borrador de ${draft.counterparty}` : `Borrar el borrador de ${draft.counterparty}`}
                    className={`inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-extrabold transition disabled:opacity-60 ${confirmId === draft.id ? "bg-[var(--danger-soft)] text-[var(--danger-text)]" : "text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--danger-text)]"}`}
                  >
                    {busy ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Trash2 aria-hidden="true" className="size-4" />}
                    {confirmId === draft.id && "¿Borrar?"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {selling && <DraftForm sale={selling} onSave={sales.saveDraft} onSaved={onSaved} onClose={() => setSelling(null)} />}
      <Toast message={toast} />
    </div>
  );
}

function TotalsGrid({ totals }: { totals: SalesTotals }) {
  const items: [string, number | null][] = [
    ["Cobrado", totals.collectedCents],
    ["Base", totals.taxBaseCents],
    ["IVA", totals.vatCents],
    ["Comisiones", totals.commissionsCents],
    // Only when there are Stripe sales: the fee is already subtracted from the margin.
    ["Comisiones de Stripe", totals.stripeFeesCents ? totals.stripeFeesCents : null],
    ["Gastos", totals.expensesCents],
    ["Margen", totals.marginCents],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {items.filter(([, value]) => value !== null).map(([label, value]) => (
        <div key={label} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
          <dt className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
          <dd className="mt-0.5 text-base font-extrabold tabular-nums text-[var(--ink)]">{formatAmount(value!)}</dd>
        </div>
      ))}
    </dl>
  );
}
