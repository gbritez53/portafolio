import { useMemo, useState } from "react";
import { ChevronDown, Search, Target } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityTimeline, Badge, Details, EmptyState, ExternalUrl, FilterChips, opportunityTone, Panel, ResourceView, TextBlock } from "@/components/agents/ui";
import { inputClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { listActivity, listOpportunities } from "@/lib/agents-admin-api";
import { formatCents, formatDateTime, formatDay } from "@/lib/agents-admin/format";
import { countBy, filterOpportunities } from "@/lib/agents-admin/filters";
import { LEVEL_LABELS, OPPORTUNITY_ORIGIN_LABELS, OPPORTUNITY_STATUS_LABELS, OPPORTUNITY_STATUSES, type Opportunity, type OpportunityStatus } from "@/types/agents";

type StatusFilter = OpportunityStatus | "all";

export function OpportunitiesView({ admin, agentNames }: AgentsViewProps) {
  const opportunities = useAgentsResource(admin.enabled, (signal) => listOpportunities({}, signal), `opportunities:${admin.revision}`, admin.handleError);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const list = opportunities.data ?? [];
  const counts = useMemo(() => countBy(list, OPPORTUNITY_STATUSES, (item) => item.status), [list]);
  const visible = useMemo(() => filterOpportunities(list, status, search), [list, status, search]);

  return (
    <Panel title="Oportunidades" description="Todo lo que han detectado los agentes. Los estados los registran ellos; «Convertida» solo la pone el servidor al aceptarse un presupuesto." id="agents-opportunities">
      <div className="mb-4 space-y-3">
        <FilterChips<StatusFilter>
          label="Filtrar por estado"
          value={status}
          onChange={setStatus}
          options={[{ id: "all", label: "Todas", count: counts.all }, ...OPPORTUNITY_STATUSES.map((id) => ({ id, label: OPPORTUNITY_STATUS_LABELS[id], count: counts[id] }))]}
        />
        <div className="relative">
          <label htmlFor="opportunity-search" className="sr-only">Buscar oportunidades</label>
          <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input id="opportunity-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por cliente, servicio, canal o notas" className={`${inputClass} pl-11`} />
        </div>
      </div>

      <ResourceView
        resource={opportunities}
        isEmpty={(all) => all.length === 0}
        empty={<EmptyState icon={Target} title="Todavía no hay oportunidades">Cuando Dot registre posibles clientes desde /dot aparecerán aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={Search} title="Ninguna oportunidad coincide con el filtro" />
          : (
            <ul className="space-y-2.5">
              {visible.map((item) => <OpportunityCard key={item.id} item={item} admin={admin} agentNames={agentNames} />)}
            </ul>
          )}
      </ResourceView>
    </Panel>
  );
}

function OpportunityCard({ item, admin, agentNames }: { item: Opportunity } & Pick<AgentsViewProps, "admin" | "agentNames">) {
  const [open, setOpen] = useState(false);
  const detailId = `opportunity-${item.id}`;
  const history = useAgentsResource(
    admin.enabled && open,
    (signal) => listActivity({ entityType: "opportunity", entityId: item.id }, signal),
    `opportunity-history:${item.id}:${admin.revision}`,
    admin.handleError,
  );

  return (
    <li className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)]">
      <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((value) => !value)} className="flex w-full flex-col gap-2 rounded-2xl p-4 text-left sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0">
          <span className="block font-extrabold text-[var(--ink)]">{item.clientAlias}</span>
          <span className="block truncate text-sm text-[var(--muted-strong)]">{item.service || "Servicio sin especificar"} · {item.channel || "Canal sin indicar"}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={opportunityTone[item.status]}>{OPPORTUNITY_STATUS_LABELS[item.status]}</Badge>
          {item.priority === "high" && <Badge tone="danger">Prioridad alta</Badge>}
          <span className="text-sm font-extrabold tabular-nums text-[var(--ink)]">{formatCents(item.estimatedCents)}</span>
          <ChevronDown aria-hidden="true" className={`size-4 transition ${open ? "rotate-180" : ""}`} />
          <span className="sr-only">{open ? "Ocultar detalle" : "Ver detalle"}</span>
        </span>
      </button>
      {open && (
        <div id={detailId} className="space-y-4 border-t border-[var(--line)] p-4">
          <Details
            items={[
              ["Identificador", <code key="id" className="font-mono text-xs">{item.id}</code>],
              ["Fecha de detección", formatDateTime(item.detectedAt)],
              ["Agente responsable", agentNames[item.agentId] ?? "—"],
              ["Cliente", item.clientAlias],
              ["Origen", OPPORTUNITY_ORIGIN_LABELS[item.origin]],
              ["Canal de origen", item.channel],
              ["URL de la oportunidad", <ExternalUrl key="url" url={item.url} />],
              ["Servicio solicitado", item.service],
              ["Presupuesto estimado", formatCents(item.estimatedCents)],
              ["Dificultad", LEVEL_LABELS[item.difficulty]],
              ["Prioridad", LEVEL_LABELS[item.priority]],
              ["Estado", OPPORTUNITY_STATUS_LABELS[item.status]],
              ["Próximo seguimiento", formatDay(item.nextFollowUp)],
              ["Última modificación", formatDateTime(item.updatedAt)],
            ]}
          />
          {item.description && <TextBlock title="Descripción" text={item.description} />}
          {item.notes && <TextBlock title="Notas" text={item.notes} />}
          <div>
            <h3 className="mb-2 text-sm font-extrabold text-[var(--ink)]">Historial de acciones</h3>
            <ResourceView resource={history} isEmpty={(list) => list.length === 0} empty={<p className="text-sm text-[var(--muted-strong)]">Sin acciones registradas.</p>}>
              {(list) => <ActivityTimeline entries={list} agentNames={agentNames} compact />}
            </ResourceView>
          </div>
        </div>
      )}
    </li>
  );
}
