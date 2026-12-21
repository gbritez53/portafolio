import { useMemo, useState, type FormEvent } from "react";
import { ExternalLink, Plus, Save } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { createOpportunity, deleteOpportunity, updateOpportunity } from "@/lib/dot-api";
import { ConfirmDelete } from "@/components/agents/compact";
import { engagementLabel } from "@/lib/agents/engagements";
import { formatCents, formatDateTime, formatDay, isHttpLink, parseEurosToCents } from "@/lib/dot/format";
import {
  Badge, cardClass, Disclosure, EmptyState, Field, FormFeedback, inputClass, optionsFrom, primaryButtonClass, secondaryButtonClass, Section, Select, textareaClass,
} from "@/components/dot/ui";
import {
  LEVEL_LABELS, OPPORTUNITY_ORIGIN_LABELS, OPPORTUNITY_STATUS_LABELS, OPPORTUNITY_STATUSES,
  type Level, type Opportunity, type OpportunityOrigin, type OpportunityStatus, type Quote,
} from "@/types/agents";

type EditableStatus = Exclude<OpportunityStatus, "converted">;
const EDITABLE_STATUSES = OPPORTUNITY_STATUSES.filter((status): status is EditableStatus => status !== "converted");

const STATUS_TONE: Record<OpportunityStatus, "neutral" | "accent" | "success" | "danger" | "warning"> = {
  detected: "neutral", analyzed: "neutral", contacted: "accent", negotiating: "warning", converted: "success", discarded: "danger",
};

const EXTENSION_HINT = "Solo si es un trabajo adicional del mismo encargo: suma con él para el límite de aprobación. Después solo Gabriel puede cambiar o quitar el vínculo.";
const INDEPENDENT_OPTION = { value: "", label: "No, es un encargo independiente" };

/** Orders an opportunity can extend: those that are not an extension themselves (links are flat). */
const rootOpportunities = (opportunities: Opportunity[], exceptId?: string) =>
  opportunities.filter((item) => !item.parentOpportunityId && item.id !== exceptId);

const parentOptions = (roots: Opportunity[]) => [INDEPENDENT_OPTION, ...roots.map((item) => ({ value: item.id, label: engagementLabel(item) }))];

/** «Ampliación de …» badge naming the root order; nothing for an independent order. */
function ExtensionBadge({ opportunity, opportunities }: { opportunity: Opportunity; opportunities: Opportunity[] }) {
  if (!opportunity.parentOpportunityId) return null;
  const parent = opportunities.find((item) => item.id === opportunity.parentOpportunityId);
  return <Badge tone="accent">Ampliación de {parent ? engagementLabel(parent) : "otro encargo"}</Badge>;
}

function CreateOpportunityForm({ workspace, opportunities }: { workspace: DotWorkspace; opportunities: Opportunity[] }) {
  const form = useDotForm();
  const [clientAlias, setClientAlias] = useState("");
  const [origin, setOrigin] = useState<OpportunityOrigin>("found");
  const [channel, setChannel] = useState("");
  const [url, setUrl] = useState("");
  const [service, setService] = useState("");
  const [description, setDescription] = useState("");
  const [estimated, setEstimated] = useState("");
  const [difficulty, setDifficulty] = useState<Level>("medium");
  const [priority, setPriority] = useState<Level>("medium");
  const [status, setStatus] = useState<EditableStatus>("detected");
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [notes, setNotes] = useState("");
  const [chosenParent, setParentId] = useState("");
  const roots = rootOpportunities(opportunities);
  // The list reloads after each write: the choice always points to a visible option.
  const parentId = roots.some((item) => item.id === chosenParent) ? chosenParent : "";

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!clientAlias.trim()) return form.setError("Escribe un alias para el cliente.");
    const estimatedCents = estimated.trim() ? parseEurosToCents(estimated) : null;
    if (estimated.trim() && estimatedCents === null) return form.setError("El importe estimado no es válido (por ejemplo 25 o 25,50).");
    const result = await form.submit(
      (id) => workspace.run(() => createOpportunity({
        id, clientAlias: clientAlias.trim(), origin, channel, url: url.trim(), service, description, estimatedCents,
        difficulty, priority, status, notes, nextFollowUp: nextFollowUp || null,
        ...(parentId ? { parentOpportunityId: parentId } : {}),
      }), `Oportunidad «${clientAlias.trim()}» registrada.`),
      `Oportunidad «${clientAlias.trim()}» registrada.`,
    );
    if (result.ok) {
      setClientAlias(""); setChannel(""); setUrl(""); setService(""); setDescription(""); setEstimated(""); setNotes(""); setNextFollowUp("");
      setStatus("detected"); setParentId("");
    }
  }

  return (
    <form id="oportunidad-nueva-form" method="post" onSubmit={onSubmit} className={`${cardClass} space-y-4`} aria-labelledby="oportunidad-nueva-titulo">
      <h3 id="oportunidad-nueva-titulo" className="text-lg font-extrabold text-[var(--ink)]">Registrar oportunidad</h3>
      <div className="grid gap-4 md:grid-cols-2">
        <Field id="oportunidad-nueva-cliente" label="Alias del cliente">
          <input id="oportunidad-nueva-cliente" value={clientAlias} onChange={(event) => setClientAlias(event.target.value)} required maxLength={200} className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-origen" label="Origen">
          <Select id="oportunidad-nueva-origen" value={origin} onChange={(value) => setOrigin(value as OpportunityOrigin)} options={optionsFrom(OPPORTUNITY_ORIGIN_LABELS)} />
        </Field>
        <Field id="oportunidad-nueva-canal" label="Canal">
          <input id="oportunidad-nueva-canal" value={channel} onChange={(event) => setChannel(event.target.value)} maxLength={100} placeholder="Por ejemplo, LinkedIn o formulario web" className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-url" label="Enlace (opcional)">
          <input id="oportunidad-nueva-url" type="url" value={url} onChange={(event) => setUrl(event.target.value)} maxLength={2048} placeholder="https://" className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-servicio" label="Servicio">
          <input id="oportunidad-nueva-servicio" value={service} onChange={(event) => setService(event.target.value)} maxLength={300} className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-estimado" label="Importe estimado en euros (opcional)">
          <input id="oportunidad-nueva-estimado" inputMode="decimal" value={estimated} onChange={(event) => setEstimated(event.target.value)} placeholder="25,00" className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-dificultad" label="Dificultad">
          <Select id="oportunidad-nueva-dificultad" value={difficulty} onChange={(value) => setDifficulty(value as Level)} options={optionsFrom(LEVEL_LABELS)} />
        </Field>
        <Field id="oportunidad-nueva-prioridad" label="Prioridad">
          <Select id="oportunidad-nueva-prioridad" value={priority} onChange={(value) => setPriority(value as Level)} options={optionsFrom(LEVEL_LABELS)} />
        </Field>
        <Field id="oportunidad-nueva-estado" label="Estado">
          <Select id="oportunidad-nueva-estado" value={status} onChange={(value) => setStatus(value as EditableStatus)} options={optionsFrom(OPPORTUNITY_STATUS_LABELS, EDITABLE_STATUSES)} />
        </Field>
        <Field id="oportunidad-nueva-seguimiento" label="Próximo seguimiento (opcional)">
          <input id="oportunidad-nueva-seguimiento" type="date" value={nextFollowUp} onChange={(event) => setNextFollowUp(event.target.value)} className={inputClass} />
        </Field>
        <Field id="oportunidad-nueva-ampliacion" label="Es ampliación de (opcional)" hint={EXTENSION_HINT}>
          <Select id="oportunidad-nueva-ampliacion" value={parentId} onChange={setParentId} options={parentOptions(roots)} />
        </Field>
      </div>
      <Field id="oportunidad-nueva-descripcion" label="Descripción">
        <textarea id="oportunidad-nueva-descripcion" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} className={textareaClass} />
      </Field>
      <Field id="oportunidad-nueva-notas" label="Notas">
        <textarea id="oportunidad-nueva-notas" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} className={textareaClass} />
      </Field>
      <FormFeedback id="oportunidad-nueva" error={form.error} success={form.success} />
      <button id="oportunidad-nueva-guardar" type="submit" disabled={form.pending} className={primaryButtonClass}>
        <Plus aria-hidden className="size-4" /> {form.pending ? "Guardando…" : "Registrar oportunidad"}
      </button>
    </form>
  );
}

function UpdateOpportunityForm({ opportunity, workspace, opportunities }: { opportunity: Opportunity; workspace: DotWorkspace; opportunities: Opportunity[] }) {
  const form = useDotForm();
  const prefix = `oportunidad-${opportunity.id}`;
  const converted = opportunity.status === "converted";
  const [status, setStatus] = useState<OpportunityStatus>(opportunity.status);
  const [priority, setPriority] = useState<Level>(opportunity.priority);
  const [nextFollowUp, setNextFollowUp] = useState(opportunity.nextFollowUp ?? "");
  const [notes, setNotes] = useState(opportunity.notes);
  const currentParent = opportunity.parentOpportunityId ?? "";
  const [parentId, setParentId] = useState(currentParent);
  const extensionCount = opportunities.filter((item) => item.parentOpportunityId === opportunity.id).length;
  // The current parent stays listed even if it is missing from the list, so the select never shows a wrong value.
  const roots = rootOpportunities(opportunities, opportunity.id);
  const options = parentOptions(roots);
  if (currentParent && !roots.some((item) => item.id === currentParent)) options.push({ value: currentParent, label: "Otro encargo" });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await form.submit(() => workspace.run(() => updateOpportunity({
      id: opportunity.id,
      expectedVersion: opportunity.version,
      ...(converted ? {} : { status: status as EditableStatus }),
      priority,
      nextFollowUp: nextFollowUp || null,
      notes,
      // Sent only when changed: the server lets the agent link an independent order, and answers owner_only otherwise.
      ...(parentId !== currentParent ? { parentOpportunityId: parentId || null } : {}),
    }), `Oportunidad «${opportunity.clientAlias}» actualizada.`), "Oportunidad actualizada.");
  }

  return (
    <form id={`${prefix}-actualizar`} method="post" onSubmit={onSubmit} className="space-y-3 border-t border-[var(--line)] pt-3" aria-label={`Actualizar oportunidad ${opportunity.clientAlias}`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${prefix}-estado`} label="Estado" hint={converted ? "Convertida por el servidor al aceptarse un presupuesto: no se puede cambiar." : undefined}>
          <Select
            id={`${prefix}-estado`}
            value={status}
            onChange={(value) => setStatus(value as OpportunityStatus)}
            options={optionsFrom(OPPORTUNITY_STATUS_LABELS, converted ? ["converted"] : EDITABLE_STATUSES)}
            disabled={converted}
          />
        </Field>
        <Field id={`${prefix}-prioridad`} label="Prioridad">
          <Select id={`${prefix}-prioridad`} value={priority} onChange={(value) => setPriority(value as Level)} options={optionsFrom(LEVEL_LABELS)} />
        </Field>
        <Field id={`${prefix}-seguimiento`} label="Próximo seguimiento">
          <input id={`${prefix}-seguimiento`} type="date" value={nextFollowUp} onChange={(event) => setNextFollowUp(event.target.value)} className={inputClass} />
        </Field>
      </div>
      <Field id={`${prefix}-notas`} label="Notas">
        <textarea id={`${prefix}-notas`} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} className={textareaClass} />
      </Field>
      {extensionCount > 0 ? (
        <p id={`${prefix}-ampliaciones`} className="text-sm font-semibold text-[var(--muted-strong)]">
          Encargo principal con {extensionCount} {extensionCount === 1 ? "ampliación" : "ampliaciones"}: suman con él para el límite de aprobación.
        </p>
      ) : (
        <Field id={`${prefix}-ampliacion`} label="Es ampliación de" hint={EXTENSION_HINT}>
          <Select id={`${prefix}-ampliacion`} value={parentId} onChange={setParentId} options={options} />
        </Field>
      )}
      <FormFeedback id={`${prefix}-actualizar`} error={form.error} success={form.success} />
      <button id={`${prefix}-guardar`} type="submit" disabled={form.pending} className={secondaryButtonClass}>
        <Save aria-hidden className="size-4" /> {form.pending ? "Guardando…" : "Guardar cambios de la oportunidad"}
      </button>
    </form>
  );
}

/**
 * Permanent deletion of an opportunity that is not interesting. Only without quotes or extensions: those keep the job's
 * history and can only be marked «Descartada» (the server checks it again).
 */
function DeleteOpportunity({ opportunity, workspace, blocked }: { opportunity: Opportunity; workspace: DotWorkspace; blocked: string }) {
  const [pending, setPending] = useState(false);
  const prefix = `oportunidad-${opportunity.id}`;
  if (opportunity.status === "converted") return null;
  if (blocked) return <p id={`${prefix}-eliminar-bloqueado`} className="text-sm font-semibold text-[var(--muted-strong)]">{blocked}</p>;

  async function remove() {
    setPending(true);
    const result = await workspace.run(() => deleteOpportunity({ id: opportunity.id, expectedVersion: opportunity.version }), `Oportunidad «${opportunity.clientAlias}» eliminada.`);
    if (!result.ok) setPending(false);
  }

  return (
    <ConfirmDelete id={`${prefix}-eliminar`} label="Eliminar oportunidad" pending={pending} onConfirm={() => void remove()} buttonClass={secondaryButtonClass}
      question={`¿Eliminar «${opportunity.clientAlias}» definitivamente? No se puede deshacer.`} />
  );
}

/** Oportunidades encontradas por Dot y solicitudes recibidas, con filtros visibles. */
export function OpportunitiesSection({ workspace, opportunities, quotes = [] }: { workspace: DotWorkspace; opportunities: Opportunity[]; quotes?: Quote[] }) {
  const quoted = useMemo(() => new Set(quotes.map((quote) => quote.opportunityId)), [quotes]);
  const deleteBlocked = (opportunity: Opportunity) =>
    quoted.has(opportunity.id) ? "Tiene presupuestos: no se puede eliminar, márcala como «Descartada»."
      : opportunities.some((item) => item.parentOpportunityId === opportunity.id) ? "Tiene ampliaciones: no se puede eliminar, márcala como «Descartada»."
        : "";
  const [statusFilter, setStatusFilter] = useState("");
  const [originFilter, setOriginFilter] = useState("");
  const visible = useMemo(
    () => opportunities.filter((item) => (!statusFilter || item.status === statusFilter) && (!originFilter || item.origin === originFilter)),
    [opportunities, statusFilter, originFilter],
  );

  return (
    <Section id="oportunidades" title="Oportunidades y solicitudes recibidas" description="Registra cada oportunidad y mantén su estado: Detectada → Analizada → Contactada → En negociación → Convertida o Descartada.">
      <CreateOpportunityForm workspace={workspace} opportunities={opportunities} />

      <div role="search" aria-label="Filtrar oportunidades" className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <Field id="oportunidades-filtro-estado" label="Filtrar por estado">
          <Select id="oportunidades-filtro-estado" value={statusFilter} onChange={setStatusFilter} options={[{ value: "", label: "Todos los estados" }, ...optionsFrom(OPPORTUNITY_STATUS_LABELS)]} />
        </Field>
        <Field id="oportunidades-filtro-origen" label="Filtrar por origen">
          <Select id="oportunidades-filtro-origen" value={originFilter} onChange={setOriginFilter} options={[{ value: "", label: "Todos los orígenes" }, ...optionsFrom(OPPORTUNITY_ORIGIN_LABELS)]} />
        </Field>
      </div>
      <p id="oportunidades-recuento" className="text-sm font-bold text-[var(--muted-strong)]">Mostrando {visible.length} de {opportunities.length} oportunidades.</p>

      {visible.length === 0 ? (
        <EmptyState id="oportunidades-vacio">
          {opportunities.length === 0 ? "Todavía no has registrado ninguna oportunidad." : "Ninguna oportunidad coincide con los filtros."}
        </EmptyState>
      ) : (
        <ul id="oportunidades-lista" className="grid gap-4 xl:grid-cols-2">
          {visible.map((opportunity) => (
            <li key={`${opportunity.id}-${opportunity.version}`}>
              <article id={`oportunidad-${opportunity.id}`} aria-labelledby={`oportunidad-${opportunity.id}-titulo`} className={`${cardClass} space-y-3`}>
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 id={`oportunidad-${opportunity.id}-titulo`} className="text-lg font-extrabold text-[var(--ink)]">{opportunity.clientAlias}</h3>
                    <p className="text-sm font-semibold text-[var(--muted-strong)]">{opportunity.service || "Servicio sin indicar"}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ExtensionBadge opportunity={opportunity} opportunities={opportunities} />
                    <Badge tone={STATUS_TONE[opportunity.status]}>Estado: {OPPORTUNITY_STATUS_LABELS[opportunity.status]}</Badge>
                  </div>
                </header>
                <p className="text-sm font-semibold text-[var(--muted-strong)]">
                  Estimado: <strong className="tabular-nums text-[var(--ink)]">{opportunity.estimatedCents === null ? "—" : formatCents(opportunity.estimatedCents)}</strong>
                  {" · "}Próximo seguimiento: <strong className="text-[var(--ink)]">{formatDay(opportunity.nextFollowUp)}</strong>
                </p>
                <Disclosure id={`oportunidad-${opportunity.id}-detalles`} summary="Ver detalles">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <dt className="font-bold text-[var(--muted-strong)]">Origen</dt><dd className="font-semibold">{OPPORTUNITY_ORIGIN_LABELS[opportunity.origin]}</dd>
                    <dt className="font-bold text-[var(--muted-strong)]">Canal</dt><dd className="font-semibold">{opportunity.channel || "—"}</dd>
                    <dt className="font-bold text-[var(--muted-strong)]">Estimado</dt><dd className="font-semibold">{opportunity.estimatedCents === null ? "—" : formatCents(opportunity.estimatedCents)}</dd>
                    <dt className="font-bold text-[var(--muted-strong)]">Dificultad / prioridad</dt><dd className="font-semibold">{LEVEL_LABELS[opportunity.difficulty]} / {LEVEL_LABELS[opportunity.priority]}</dd>
                    <dt className="font-bold text-[var(--muted-strong)]">Detectada</dt><dd className="font-semibold">{formatDateTime(opportunity.detectedAt)}</dd>
                    <dt className="font-bold text-[var(--muted-strong)]">Próximo seguimiento</dt><dd className="font-semibold">{formatDay(opportunity.nextFollowUp)}</dd>
                  </dl>
                  {opportunity.description && <p className="whitespace-pre-wrap text-sm font-semibold text-[var(--ink)]">{opportunity.description}</p>}
                  {isHttpLink(opportunity.url) && (
                    <a href={opportunity.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-sm font-extrabold text-[var(--accent-text-strong)] underline">
                      Abrir enlace de la oportunidad <ExternalLink aria-hidden className="size-3.5" />
                    </a>
                  )}
                </Disclosure>
                <UpdateOpportunityForm opportunity={opportunity} workspace={workspace} opportunities={opportunities} />
                <DeleteOpportunity opportunity={opportunity} workspace={workspace} blocked={deleteBlocked(opportunity)} />
              </article>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
