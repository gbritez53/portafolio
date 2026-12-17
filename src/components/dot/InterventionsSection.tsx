import { useState, type FormEvent } from "react";
import { LifeBuoy } from "lucide-react";
import { useDotForm } from "@/hooks/useDotForm";
import type { DotWorkspace } from "@/hooks/useDotWorkspace";
import { createIntervention } from "@/lib/dot-api";
import { formatDateTime } from "@/lib/dot/format";
import { Badge, cardClass, EmptyState, Field, FormFeedback, optionsFrom, primaryButtonClass, Section, Select, textareaClass } from "@/components/dot/ui";
import {
  INTERVENTION_STATUS_LABELS, INTERVENTION_URGENCY_LABELS, type AgentIntervention, type InterventionUrgency, type Opportunity, type Order, type Quote,
} from "@/types/agents";

type EntityType = "opportunity" | "quote" | "order";
const ENTITY_LABELS: Record<EntityType, string> = { opportunity: "Oportunidad", quote: "Presupuesto", order: "Pedido" };

/** Solicitar ayuda a Gabriel, opcionalmente sobre una oportunidad, presupuesto o pedido propio. */
export function InterventionsSection({ workspace, interventions, opportunities, quotes, orders }: {
  workspace: DotWorkspace;
  interventions: AgentIntervention[];
  opportunities: Opportunity[];
  quotes: Quote[];
  orders: Order[];
}) {
  const form = useDotForm();
  const [message, setMessage] = useState("");
  const [urgency, setUrgency] = useState<InterventionUrgency>("normal");
  const [entity, setEntity] = useState("");

  const entityOptions = [
    { value: "", label: "Sin relación con un registro" },
    ...opportunities.map((item) => ({ value: `opportunity:${item.id}`, label: `Oportunidad · ${item.clientAlias}` })),
    ...quotes.map((item) => ({ value: `quote:${item.id}`, label: `Presupuesto · ${item.number} · ${item.clientName}` })),
    ...orders.map((item) => ({ value: `order:${item.id}`, label: `Pedido · ${item.code} · ${item.clientName}` })),
  ];
  const describe = (item: AgentIntervention) => {
    if (!item.entityType || !item.entityId) return null;
    const label = ENTITY_LABELS[item.entityType as EntityType] ?? item.entityType;
    const name = item.entityType === "opportunity" ? opportunities.find((x) => x.id === item.entityId)?.clientAlias
      : item.entityType === "quote" ? quotes.find((x) => x.id === item.entityId)?.number
        : orders.find((x) => x.id === item.entityId)?.code;
    return `${label}: ${name ?? item.entityId}`;
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!message.trim()) return form.setError("Escribe qué necesitas de Gabriel.");
    const [entityType, entityId] = entity ? (entity.split(":") as [EntityType, string]) : [undefined, undefined];
    const result = await form.submit(
      (id) => workspace.run(() => createIntervention({ id, message: message.trim(), urgency, entityType, entityId }), "Intervención solicitada a Gabriel."),
      "Intervención solicitada a Gabriel. Verás su respuesta aquí cuando la resuelva.",
    );
    if (result.ok) { setMessage(""); setEntity(""); setUrgency("normal"); }
  }

  return (
    <Section id="intervenciones" title="Solicitar intervención de Gabriel" description="Pide ayuda cuando necesites una decisión, un dato o una acción que solo Gabriel puede hacer.">
      <form id="intervencion-nueva-form" method="post" onSubmit={onSubmit} className={`${cardClass} space-y-4`} aria-label="Solicitar intervención de Gabriel">
        <Field id="intervencion-nueva-mensaje" label="Qué necesitas">
          <textarea id="intervencion-nueva-mensaje" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} required className={textareaClass} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="intervencion-nueva-urgencia" label="Urgencia">
            <Select id="intervencion-nueva-urgencia" value={urgency} onChange={(value) => setUrgency(value as InterventionUrgency)} options={optionsFrom(INTERVENTION_URGENCY_LABELS)} />
          </Field>
          <Field id="intervencion-nueva-registro" label="Relacionada con (opcional)">
            <Select id="intervencion-nueva-registro" value={entity} onChange={setEntity} options={entityOptions} />
          </Field>
        </div>
        <FormFeedback id="intervencion-nueva" error={form.error} success={form.success} />
        <button id="intervencion-nueva-enviar" type="submit" disabled={form.pending} className={primaryButtonClass}>
          <LifeBuoy aria-hidden className="size-4" /> {form.pending ? "Enviando…" : "Solicitar intervención de Gabriel"}
        </button>
      </form>

      {interventions.length === 0 ? (
        <EmptyState id="intervenciones-vacio">No has solicitado ninguna intervención.</EmptyState>
      ) : (
        <ul id="intervenciones-lista" className="space-y-3">
          {interventions.map((item) => (
            <li key={item.id} id={`intervencion-${item.id}`} className={`${cardClass} space-y-1.5`}>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={item.status === "resolved" ? "success" : "warning"}>Estado: {INTERVENTION_STATUS_LABELS[item.status]}</Badge>
                <Badge tone={item.urgency === "high" ? "danger" : "neutral"}>Urgencia: {INTERVENTION_URGENCY_LABELS[item.urgency]}</Badge>
              </div>
              <p className="whitespace-pre-wrap text-sm font-semibold text-[var(--ink)]">{item.message}</p>
              <p className="text-xs font-bold text-[var(--muted-strong)]">Solicitada {formatDateTime(item.createdAt)}{describe(item) ? ` · ${describe(item)}` : ""}</p>
              {item.status === "resolved" && (
                <p className="rounded-2xl border border-[var(--success-border)] bg-[var(--success-soft)] px-3 py-2 text-sm font-semibold text-[var(--success-text)]">
                  Respuesta de Gabriel ({formatDateTime(item.resolvedAt)}): {item.resolution}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
