import { useMemo, useState } from "react";
import { CalendarClock, ChevronDown, Link2, Search, Target } from "lucide-react";
import { ListFilter, ListTools } from "@/components/agents/ListTools";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityFeed, ConfirmDelete, Disclosure } from "@/components/agents/compact";
import { Badge, Details, EmptyState, ExternalUrl, InlineError, opportunityTone, Panel, ResourceView, smallButtonClass, TextBlock } from "@/components/agents/ui";
import { labelClass, Select } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { deleteOpportunity, listActivity, listOpportunities, setOpportunityParent } from "@/lib/agents-admin-api";
import { engagementLabel } from "@/lib/agents/engagements";
import { formatCents, formatDateTime, formatDay } from "@/lib/agents-admin/format";
import { countBy, filterOpportunities } from "@/lib/agents-admin/filters";
import { LEVEL_LABELS, OPPORTUNITY_ORIGIN_LABELS, OPPORTUNITY_STATUS_LABELS, OPPORTUNITY_STATUSES, type Opportunity, type OpportunityStatus } from "@/types/agents";

type StatusFilter = OpportunityStatus | "all";

export function OpportunitiesView({ admin, agentNames, showToast }: AgentsViewProps) {
  const opportunities = useAgentsResource(admin.enabled, (signal) => listOpportunities({}, signal), `opportunities:${admin.revision}`, admin.handleError);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const list = opportunities.data ?? [];
  const counts = useMemo(() => countBy(list, OPPORTUNITY_STATUSES, (item) => item.status), [list]);
  const visible = useMemo(() => filterOpportunities(list, status, search), [list, status, search]);

  return (
    <Panel title="Oportunidades" description="Cuando el cliente acepta un presupuesto, la oportunidad pasa a «Convertida»." id="agents-opportunities">
      <ListTools label="Buscar oportunidades" search={search} setSearch={setSearch} placeholder="Cliente, servicio, canal o notas"
        filtered={status !== "all"} visible={visible.length} total={list.length} onReset={() => setStatus("all")}>
        <ListFilter<StatusFilter>
          label="Estado de la oportunidad"
          value={status}
          onChange={setStatus}
          options={[{ id: "all", label: "Todas", count: counts.all }, ...OPPORTUNITY_STATUSES.map((id) => ({ id, label: OPPORTUNITY_STATUS_LABELS[id], count: counts[id] }))]}
        />
      </ListTools>

      <ResourceView
        resource={opportunities}
        isEmpty={(all) => all.length === 0}
        empty={<EmptyState icon={Target} title="Todavía no hay oportunidades">Cuando el agente registre posibles clientes desde /dot aparecerán aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={Search} title="Ninguna oportunidad coincide con el filtro" />
          : (
            <ul className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              {visible.map((item) => <OpportunityRow key={item.id} item={item} opportunities={list} admin={admin} agentNames={agentNames} showToast={showToast} />)}
            </ul>
          )}
      </ResourceView>
    </Panel>
  );
}

/** Root order of an extension, looked up in the full list (not the filtered one). */
const parentOf = (item: Opportunity, opportunities: Opportunity[]) =>
  item.parentOpportunityId ? opportunities.find((candidate) => candidate.id === item.parentOpportunityId) : undefined;

type RowProps = { item: Opportunity; opportunities: Opportunity[] } & Pick<AgentsViewProps, "admin" | "agentNames" | "showToast">;

export function OpportunityRow({ item, opportunities, admin, agentNames, showToast }: RowProps) {
  const [open, setOpen] = useState(false);
  const detailId = `opportunity-${item.id}`;
  const parent = parentOf(item, opportunities);
  const history = useAgentsResource(
    admin.enabled && open,
    (signal) => listActivity({ entityType: "opportunity", entityId: item.id }, signal),
    `opportunity-history:${item.id}:${admin.revision}`,
    admin.handleError,
  );

  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((value) => !value)} className="flex w-full items-start gap-3 px-3.5 py-3 text-left transition hover:bg-[var(--surface-soft)]">
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate font-extrabold text-[var(--ink)]">{item.clientAlias}</span>
            <span className="shrink-0 text-sm font-extrabold tabular-nums text-[var(--ink)]">{formatCents(item.estimatedCents)}</span>
          </span>
          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-[var(--muted-strong)]">
            <span className="min-w-0 truncate">{item.service || "Servicio sin especificar"}</span>
            <span className="flex flex-wrap items-center gap-1.5">
              {item.nextFollowUp && (
                <span className="inline-flex items-center gap-1 font-bold"><CalendarClock aria-hidden="true" className="size-3.5" /> Seguimiento {formatDay(item.nextFollowUp)}</span>
              )}
              {item.parentOpportunityId && (
                <Badge tone="info"><span className="max-w-[13rem] truncate sm:max-w-xs">Ampliación de {parent ? engagementLabel(parent) : "otro encargo"}</span></Badge>
              )}
              {item.priority === "high" && <Badge tone="danger">Prioridad alta</Badge>}
              <Badge tone={opportunityTone[item.status]}>{OPPORTUNITY_STATUS_LABELS[item.status]}</Badge>
            </span>
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={`mt-1 size-4 shrink-0 text-[var(--muted-strong)] transition ${open ? "rotate-180" : ""}`} />
        <span className="sr-only">{open ? "Ocultar detalle" : "Ver detalle"}</span>
      </button>
      {open && (
        <div id={detailId} className="space-y-3 border-t border-[var(--line)] bg-[var(--surface-soft)] p-3.5">
          <Details
            items={[
              ["Canal de origen", item.channel],
              ["Origen", OPPORTUNITY_ORIGIN_LABELS[item.origin]],
              ["Agente responsable", agentNames[item.agentId] ?? "—"],
              ["Fecha de detección", formatDateTime(item.detectedAt)],
              ["Dificultad", LEVEL_LABELS[item.difficulty]],
              ["Prioridad", LEVEL_LABELS[item.priority]],
              ["Próximo seguimiento", formatDay(item.nextFollowUp)],
              ["URL de la oportunidad", <ExternalUrl key="url" url={item.url} />],
            ]}
          />
          {item.description && <TextBlock title="Descripción" text={item.description} />}
          {item.notes && <TextBlock title="Notas" text={item.notes} />}
          <ExtensionLinkControl key={`${item.id}:${item.version}`} item={item} opportunities={opportunities} admin={admin} showToast={showToast} />
          <DeleteOpportunityControl item={item} opportunities={opportunities} admin={admin} showToast={showToast} />
          <Disclosure summary="Historial de acciones" meta={history.data ? history.data.length : undefined}>
            <ResourceView resource={history} isEmpty={(list) => list.length === 0} empty={<p className="text-sm text-[var(--muted-strong)]">Sin acciones registradas.</p>}>
              {(list) => <ActivityFeed entries={list} agentNames={agentNames} grouped={false} />}
            </ResourceView>
          </Disclosure>
          <Disclosure summary="Identificadores y fechas">
            <Details
              items={[
                ["Identificador", <code key="id" className="break-all font-mono text-xs">{item.id}</code>],
                ["Última modificación", formatDateTime(item.updatedAt)],
              ]}
            />
          </Disclosure>
        </div>
      )}
    </li>
  );
}

/**
 * Owner-only control to mark the opportunity as an extension of another root order of the same agent, or to unlink it.
 * The server validates the link again, stores the root and rejects stale versions.
 */
export function ExtensionLinkControl({ item, opportunities, admin, showToast }: Omit<RowProps, "agentNames">) {
  const current = item.parentOpportunityId ?? "";
  const [parentId, setParentId] = useState(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const extensions = opportunities.filter((candidate) => candidate.parentOpportunityId === item.id).length;
  const roots = opportunities.filter((candidate) => candidate.agentId === item.agentId && candidate.id !== item.id && !candidate.parentOpportunityId);
  const selectId = `opportunity-parent-${item.id}`;

  const save = async (next: string) => {
    setSaving(true);
    const result = await admin.run(() => setOpportunityParent({ id: item.id, expectedVersion: item.version, parentOpportunityId: next || null }));
    setSaving(false);
    if (result.ok) {
      setError("");
      showToast(next ? "Registrada como ampliación" : "Ahora es un encargo independiente");
    } else {
      setError(result.error);
    }
  };

  return (
    <section aria-labelledby={`${selectId}-title`} className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3">
      <h3 id={`${selectId}-title`} className="flex items-center gap-2 text-sm font-extrabold text-[var(--ink)]"><Link2 aria-hidden="true" className="size-4" /> Encargo</h3>
      <p className="text-xs text-[var(--muted-strong)]">Las ampliaciones suman con su encargo para el límite de aprobación.</p>
      {extensions > 0 ? (
        <p className="text-sm font-bold text-[var(--ink)]">Tiene {extensions} {extensions === 1 ? "ampliación" : "ampliaciones"}: es el encargo principal y no puede ser ampliación de otro.</p>
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void save(parentId);
          }}
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={selectId} className={labelClass}>Es ampliación de</label>
            <Select id={selectId} value={parentId} onChange={(event) => setParentId(event.target.value)} disabled={saving}>
              <option value="">Encargo independiente</option>
              {roots.map((root) => <option key={root.id} value={root.id}>{engagementLabel(root)}</option>)}
              {current && !roots.some((root) => root.id === current) && <option value={current}>Otro encargo</option>}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving || parentId === current} className={smallButtonClass}>{saving ? "Guardando…" : "Guardar vínculo"}</button>
            {current && <button type="button" disabled={saving} onClick={() => void save("")} className={smallButtonClass}>Quitar vínculo</button>}
          </div>
        </form>
      )}
      <InlineError message={error} />
    </section>
  );
}

/**
 * Permanent deletion of an opportunity that is not interesting. The server refuses it when there are quotes, orders or
 * extensions (they keep the job's history): those can only be discarded.
 */
export function DeleteOpportunityControl({ item, opportunities, admin, showToast }: Omit<RowProps, "agentNames">) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (item.status === "converted") return null;
  const hasExtensions = opportunities.some((candidate) => candidate.parentOpportunityId === item.id);

  const remove = async () => {
    setPending(true);
    const result = await admin.run(() => deleteOpportunity({ id: item.id, expectedVersion: item.version }));
    setPending(false);
    if (result.ok) showToast(`Oportunidad «${item.clientAlias}» eliminada`);
    else setError(result.error);
  };

  return (
    <div className="space-y-2">
      {hasExtensions
        ? <p className="text-xs text-[var(--muted-strong)]">Tiene ampliaciones vinculadas: no se puede eliminar, solo descartar.</p>
        : (
          <ConfirmDelete id={`opportunity-delete-${item.id}`} label="Eliminar oportunidad" pending={pending} onConfirm={() => void remove()} buttonClass={smallButtonClass}
            question={`¿Eliminar «${item.clientAlias}» definitivamente? No se puede deshacer; en Actividad quedará constancia.`} />
        )}
      <InlineError message={error} />
    </div>
  );
}
