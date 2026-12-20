import { useMemo, useState, type FormEvent } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { createQuote, updateQuote, type QuoteFields } from "@/lib/dot-api";
import { centsToEurosInput, formatCents, parseEurosToCents } from "@/lib/dot/format";
import { approvalPreview, emptyItemDraft, itemToDraft, parseItemDrafts, parseWholeNumber, previewTotals, type ItemDraft } from "@/lib/dot/rules";
import { Callout, cardClass, Field, FormFeedback, inputClass, primaryButtonClass, secondaryButtonClass, Select, textareaClass } from "@/components/dot/ui";
import type { Opportunity, Quote } from "@/types/agents";

const MAX_ITEMS = 50;

interface Props {
  workspace: DotWorkspace;
  opportunities: Opportunity[];
  quotes: Quote[];
  thresholdCents: number;
  /** Sin presupuesto: formulario de alta. Con presupuesto: edicion completa (sube la revision si cambia el contenido). */
  quote?: Quote;
  onDone?: () => void;
}

/** Alta y edicion de presupuestos con lineas. Los totales que se muestran son una vista previa: el servidor los recalcula. */
export function QuoteEditor({ workspace, opportunities, quotes, thresholdCents, quote, onDone }: Props) {
  const form = useDotForm();
  const prefix = quote ? `presupuesto-${quote.id}-editar` : "presupuesto-nuevo";
  const candidates = opportunities.filter((item) => item.status !== "discarded" && item.status !== "converted");
  const [chosenOpportunity, setOpportunityId] = useState(quote?.opportunityId ?? candidates[0]?.id ?? "");
  // La lista de oportunidades abiertas cambia tras cada recarga: la seleccion siempre apunta a una opcion visible.
  const opportunityId = quote?.opportunityId
    ?? (candidates.some((item) => item.id === chosenOpportunity) ? chosenOpportunity : candidates[0]?.id ?? "");
  const [drafts, setDrafts] = useState<ItemDraft[]>(quote ? quote.items.map(itemToDraft) : [emptyItemDraft()]);
  const [discount, setDiscount] = useState(quote?.discountCents ? centsToEurosInput(quote.discountCents) : "");
  const [scope, setScope] = useState(quote?.scope ?? "");
  const [deliveryDays, setDeliveryDays] = useState(String(quote?.deliveryDays ?? 3));
  const [revisionsIncluded, setRevisionsIncluded] = useState(String(quote?.revisionsIncluded ?? 1));

  const parsed = useMemo(() => parseItemDrafts(drafts), [drafts]);
  const discountCents = discount.trim() ? parseEurosToCents(discount) : 0;
  const totals = previewTotals(parsed.items, discountCents ?? 0);
  const approval = opportunityId
    ? approvalPreview({ quoteId: quote?.id ?? "nuevo", opportunityId, totalCents: totals.totalCents, quotes, thresholdCents, opportunities })
    : null;

  const updateDraft = (index: number, patch: Partial<ItemDraft>) =>
    setDrafts((list) => list.map((draft, position) => (position === index ? { ...draft, ...patch } : draft)));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!quote && !opportunityId) return form.setError("Elige la oportunidad a la que pertenece el presupuesto.");
    if (parsed.errors.length) return form.setError(parsed.errors.join(" "));
    if (!parsed.items.length) return form.setError("Añade al menos una línea con descripción, cantidad y precio.");
    if (discountCents === null) return form.setError("El descuento no es un importe válido.");
    if (totals.discountTooHigh) return form.setError("El descuento no puede superar el subtotal.");
    if (!scope.trim()) return form.setError("Describe el alcance del trabajo.");
    const days = parseWholeNumber(deliveryDays, 0, 365);
    const revisions = parseWholeNumber(revisionsIncluded, 0, 20);
    if (days === null) return form.setError("El plazo de entrega debe ser un número entero de 0 a 365 días.");
    if (revisions === null) return form.setError("Las revisiones incluidas deben ser un número entero de 0 a 20.");
    const fields: QuoteFields = { items: parsed.items, discountCents, scope: scope.trim(), deliveryDays: days, revisionsIncluded: revisions };
    const message = quote ? `Presupuesto ${quote.number} guardado.` : "Presupuesto creado como borrador.";
    const result = await form.submit(
      (id) => workspace.run(() => (quote
        ? updateQuote({ id: quote.id, expectedVersion: quote.version, ...fields })
        : createQuote({ id, opportunityId, ...fields })), message),
      message,
    );
    if (result.ok) {
      if (!quote) {
        setDrafts([emptyItemDraft()]); setDiscount(""); setScope("");
      }
      onDone?.();
    }
  }

  return (
    <form id={`${prefix}-form`} method="post" onSubmit={onSubmit} className={`${quote ? "" : cardClass} space-y-4`} aria-label={quote ? `Editar presupuesto ${quote.number}` : "Crear presupuesto"}>
      {!quote && <h3 className="text-lg font-extrabold text-[var(--ink)]">Crear presupuesto</h3>}
      {quote && (
        <p className="text-sm font-semibold text-[var(--muted-strong)]">
          Cambiar líneas, descuento, alcance, plazo o revisiones crea una nueva revisión, devuelve el presupuesto a borrador y anula cualquier aprobación anterior.
        </p>
      )}
      {!quote && (
        <Field id={`${prefix}-oportunidad`} label="Oportunidad" hint={candidates.length ? undefined : "Primero registra una oportunidad abierta."}>
          <Select
            id={`${prefix}-oportunidad`}
            value={opportunityId}
            onChange={setOpportunityId}
            options={candidates.length ? candidates.map((item) => ({ value: item.id, label: `${item.clientAlias}${item.service ? ` · ${item.service}` : ""}` })) : [{ value: "", label: "No hay oportunidades abiertas" }]}
          />
        </Field>
      )}

      <fieldset className="space-y-3">
        <legend className="text-xs font-extrabold uppercase tracking-[0.12em] text-[var(--ink)]">Líneas del presupuesto</legend>
        <ol id={`${prefix}-lineas`} className="space-y-3">
          {drafts.map((draft, index) => {
            const row = `${prefix}-linea-${index + 1}`;
            return (
              <li key={index} id={row} className="grid gap-2 rounded-2xl border border-[var(--line)] p-3 sm:grid-cols-[1fr_6rem_8rem_auto] sm:items-end">
                <Field id={`${row}-descripcion`} label={`Línea ${index + 1}: descripción`}>
                  <input id={`${row}-descripcion`} value={draft.description} onChange={(event) => updateDraft(index, { description: event.target.value })} maxLength={300} className={inputClass} />
                </Field>
                <Field id={`${row}-cantidad`} label="Cantidad">
                  <input id={`${row}-cantidad`} inputMode="numeric" value={draft.quantity} onChange={(event) => updateDraft(index, { quantity: event.target.value })} className={inputClass} />
                </Field>
                <Field id={`${row}-precio`} label="Precio unidad (€)">
                  <input id={`${row}-precio`} inputMode="decimal" value={draft.unitPrice} onChange={(event) => updateDraft(index, { unitPrice: event.target.value })} placeholder="20,00" className={inputClass} />
                </Field>
                <button
                  id={`${row}-quitar`}
                  type="button"
                  onClick={() => setDrafts((list) => list.filter((_, position) => position !== index))}
                  disabled={drafts.length === 1}
                  className={secondaryButtonClass}
                >
                  <Trash2 aria-hidden className="size-4" /> Quitar línea {index + 1}
                </button>
              </li>
            );
          })}
        </ol>
        <button id={`${prefix}-anadir-linea`} type="button" onClick={() => setDrafts((list) => [...list, emptyItemDraft()])} disabled={drafts.length >= MAX_ITEMS} className={secondaryButtonClass}>
          <Plus aria-hidden className="size-4" /> Añadir línea
        </button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field id={`${prefix}-descuento`} label="Descuento (€)">
          <input id={`${prefix}-descuento`} inputMode="decimal" value={discount} onChange={(event) => setDiscount(event.target.value)} placeholder="0,00" className={inputClass} />
        </Field>
        <Field id={`${prefix}-plazo`} label="Plazo de entrega (días)">
          <input id={`${prefix}-plazo`} type="number" min={0} max={365} step={1} value={deliveryDays} onChange={(event) => setDeliveryDays(event.target.value)} className={inputClass} />
        </Field>
        <Field id={`${prefix}-revisiones`} label="Revisiones incluidas">
          <input id={`${prefix}-revisiones`} type="number" min={0} max={20} step={1} value={revisionsIncluded} onChange={(event) => setRevisionsIncluded(event.target.value)} className={inputClass} />
        </Field>
      </div>
      <Field id={`${prefix}-alcance`} label="Alcance del trabajo">
        <textarea id={`${prefix}-alcance`} value={scope} onChange={(event) => setScope(event.target.value)} maxLength={4000} className={textareaClass} />
      </Field>

      <section id={`${prefix}-vista-previa`} aria-label="Vista previa local del total" className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface-soft)] p-3 text-sm font-semibold">
        <p className="font-extrabold">Vista previa local (el servidor calcula el total definitivo al guardar)</p>
        <p>Subtotal: {formatCents(totals.subtotalCents)} · Descuento: {formatCents(discountCents ?? 0)} · Total: <strong>{formatCents(totals.totalCents)}</strong></p>
        {approval && (
          <p id={`${prefix}-acumulado`}>
            Total acumulado del encargo (con sus ampliaciones): <strong>{formatCents(approval.cumulativeCents)}</strong> · Límite de aprobación: {formatCents(thresholdCents)}
          </p>
        )}
        {parsed.errors.length > 0 && <p className="text-[var(--danger-text)]">Hay líneas incompletas: no cuentan en la vista previa.</p>}
      </section>
      {approval?.required && (
        <Callout id={`${prefix}-aviso-aprobacion`} tone="warning" title="Necesitará la aprobación de Gabriel">
          El total acumulado de este encargo (con sus ampliaciones) sería {formatCents(approval.cumulativeCents)}, igual o superior al límite de {formatCents(thresholdCents)}.
          No podrás registrar el envío ni la aceptación hasta que Gabriel apruebe esta revisión.
        </Callout>
      )}

      <FormFeedback id={prefix} error={form.error} success={form.success} />
      <div className="flex flex-wrap gap-2">
        <button id={`${prefix}-guardar`} type="submit" disabled={form.pending || (!quote && !candidates.length)} className={primaryButtonClass}>
          <Save aria-hidden className="size-4" /> {form.pending ? "Guardando…" : quote ? "Guardar cambios del presupuesto" : "Crear presupuesto (borrador)"}
        </button>
        {quote && onDone && <button id={`${prefix}-cancelar`} type="button" onClick={onDone} className={secondaryButtonClass}>Cerrar sin guardar</button>}
      </div>
    </form>
  );
}
