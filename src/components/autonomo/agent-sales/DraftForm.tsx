import { useState, type FormEvent } from "react";
import { LoaderCircle, Lock } from "lucide-react";
import { FinanceDialog, inputClass, labelClass, primaryButtonClass, Select } from "@/components/finances/FinanceDialog";
import { counterpartyLabels } from "@/components/autonomo/InvoiceForm";
import { invoiceAmounts } from "@/lib/autonomo/invoice";
import { amountToInput, formatAmount, parseAmount } from "@/lib/finance/money";
import { getTodayKey, toDateKey } from "@/lib/dates";
import type { DraftBlob } from "@/lib/autonomo/draft-blob";
import type { SaveDraftResult } from "@/hooks/useAgentSales";
import { VAT_RATES, type CounterpartyType, type VatRate } from "@/types/autonomo";
import type { AgentSale } from "@/types/agents";

interface DraftFormProps {
  sale: AgentSale;
  onSave: (draftId: string, blob: DraftBlob) => Promise<SaveDraftResult>;
  onSaved: (result: SaveDraftResult) => void;
  onClose: () => void;
}

/** Tipo de IVA que el servidor uso para la base, si cuadra con uno de los tipos de factura. Si no, el general. */
function initialVatRate(sale: AgentSale): VatRate {
  if (sale.taxBaseCents && sale.vatCents !== null) {
    const rate = Math.round((sale.vatCents * 100) / sale.taxBaseCents);
    if ((VAT_RATES as readonly number[]).includes(rate)) return rate as VatRate;
  }
  return 21;
}

const initialDate = (paidAt: string | null) => (paidAt && !Number.isNaN(Date.parse(paidAt)) ? toDateKey(new Date(paidAt)) : getTodayKey());

// Revision privada de una venta cobrada antes de guardarla como borrador cifrado. No emite ninguna factura.
export function DraftForm({ sale, onSave, onSaved, onClose }: DraftFormProps) {
  // Fijo desde que se abre: reintentar el guardado devuelve el mismo borrador en vez de crear otro.
  const [draftId] = useState(() => globalThis.crypto.randomUUID());
  const [counterparty, setCounterparty] = useState(sale.clientName);
  const [counterpartyType, setCounterpartyType] = useState<CounterpartyType>("individual");
  const [concept, setConcept] = useState(sale.service);
  // Sin base calculada por el servidor no se inventa: la escribes tu.
  const [base, setBase] = useState(sale.taxBaseCents === null ? "" : amountToInput(sale.taxBaseCents));
  const [vatRate, setVatRate] = useState<VatRate>(() => initialVatRate(sale));
  const [date, setDate] = useState(() => initialDate(sale.paidAt));
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const cents = parseAmount(base);
  const amounts = cents === null ? null : invoiceAmounts({ base: cents, vatRate, withholdingRate: 0 });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!counterparty.trim()) return setError("Escribe el cliente.");
    if (!concept.trim()) return setError("Escribe el concepto.");
    if (cents === null) return setError("Escribe una base imponible válida, por ejemplo 20,66.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Elige una fecha.");

    setSubmitting(true);
    const blob: DraftBlob = {
      sourceKind: "agent_order",
      sourceId: sale.orderId,
      orderCode: sale.orderCode,
      agentName: sale.agentName,
      counterparty: counterparty.trim(),
      counterpartyType,
      concept: concept.trim(),
      date,
      base: cents,
      vatRate,
      note: note.trim(),
      simulated: sale.simulated,
    };
    try {
      onSaved(await onSave(draftId, blob));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el borrador.");
      setSubmitting(false);
    }
  };

  return (
    <FinanceDialog eyebrow={`Ventas de agentes · ${sale.orderCode}`} title="Preparar borrador de factura" onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-5 px-5 py-6 sm:px-7 sm:py-7">
        <p className="flex gap-2 rounded-2xl bg-[var(--warning-soft)] px-4 py-3 text-sm font-bold text-[var(--warning-text)]">
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>Borrador privado para revisión: se cifra con tu bóveda, no es una factura emitida y no cuenta en tus impuestos.{sale.simulated && " Esta venta solo tiene cobros simulados."}</span>
        </p>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-2xl bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--ink)]">
          <dt className="font-bold">Pedido</dt><dd className="text-right">{sale.orderCode}</dd>
          <dt className="font-bold">Agente</dt><dd className="text-right">{sale.agentName}</dd>
          <dt className="font-bold">Total cobrado</dt><dd className="text-right tabular-nums">{formatAmount(sale.collectedCents)}</dd>
          {sale.taxBaseCents !== null && sale.vatCents !== null && (
            <>
              <dt className="font-bold">Base / IVA (servidor)</dt>
              <dd className="text-right tabular-nums">{formatAmount(sale.taxBaseCents)} / {formatAmount(sale.vatCents)}</dd>
            </>
          )}
        </dl>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={labelClass}>Cliente *</span>
            <input id="draft-counterparty" value={counterparty} onChange={(event) => setCounterparty(event.target.value)} autoFocus className={inputClass} />
          </label>
          <label className="block">
            <span className={labelClass}>Fecha</span>
            <input id="draft-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
          </label>
        </div>

        <fieldset>
          <legend className={labelClass}>Tipo de cliente</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(counterpartyLabels) as CounterpartyType[]).map((type) => (
              <button key={type} type="button" aria-pressed={counterpartyType === type} onClick={() => setCounterpartyType(type)} className={`min-h-10 rounded-full border px-3.5 text-xs font-extrabold transition ${counterpartyType === type ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--line)] text-[var(--ink)] hover:bg-[var(--surface-muted)]"}`}>
                {counterpartyLabels[type]}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="block">
          <span className={labelClass}>Concepto *</span>
          <input id="draft-concept" value={concept} onChange={(event) => setConcept(event.target.value)} className={inputClass} />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={labelClass}>Base imponible *</span>
            <div className="relative">
              <input id="draft-base" value={base} onChange={(event) => setBase(event.target.value)} inputMode="decimal" placeholder="0,00" className={`${inputClass} pr-10 text-xl tabular-nums`} />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-base font-extrabold text-[var(--muted)]">€</span>
            </div>
          </label>
          <label className="block">
            <span className={labelClass}>IVA</span>
            <Select id="draft-vat" value={vatRate} onChange={(event) => setVatRate(Number(event.target.value) as VatRate)}>
              {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}
            </Select>
          </label>
        </div>
        {sale.taxBaseCents === null && (
          <p className="-mt-3 text-xs font-bold text-[var(--muted-strong)]">El servidor no conoce la base ni el IVA de esta venta: revisa el tratamiento fiscal y escribe la base.</p>
        )}

        <label className="block">
          <span className={labelClass}>Nota</span>
          <input id="draft-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Datos fiscales pendientes, forma de pago…" className={inputClass} />
        </label>

        {amounts && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-2xl bg-[var(--surface-muted)] px-4 py-3 text-sm tabular-nums text-[var(--ink)]">
            <dt className="font-bold">Base</dt><dd className="text-right">{formatAmount(amounts.base)}</dd>
            <dt className="font-bold">+ IVA {vatRate}%</dt><dd className="text-right">{formatAmount(amounts.vat)}</dd>
            <dt className="font-extrabold">Total del borrador</dt><dd className="text-right font-extrabold">{formatAmount(amounts.total)}</dd>
          </dl>
        )}

        {error && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-sm font-bold text-[var(--danger-text)]">{error}</p>}

        <div className="flex justify-end">
          <button type="submit" disabled={submitting} className={primaryButtonClass}>
            {submitting && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />} Guardar borrador
          </button>
        </div>
      </form>
    </FinanceDialog>
  );
}
