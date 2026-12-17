import { useMemo, useState } from "react";
import { CircleCheck, History, PenLine } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityTimeline, EmptyState, FilterChips, Panel, ResourceView } from "@/components/agents/ui";
import { labelClass, Select } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { listActivity } from "@/lib/agents-admin-api";
import { activityEntityLabel, countBy } from "@/lib/agents-admin/filters";
import type { ActivityEntity, ActivitySource } from "@/types/agents";

const ENTITY_FILTERS: ActivityEntity[] = ["opportunity", "quote", "order", "payment", "intervention", "instruction", "settings", "expense", "agent", "session"];
const LIMITS = [100, 250, 500];
const SOURCES: ActivitySource[] = ["agent", "server"];

export function ActivityView({ admin, agentNames }: AgentsViewProps) {
  const [entityType, setEntityType] = useState<ActivityEntity | "">("");
  const [limit, setLimit] = useState(100);
  const [source, setSource] = useState<ActivitySource | "all">("all");
  const activity = useAgentsResource(
    admin.enabled,
    (signal) => listActivity({ entityType: entityType || undefined, limit }, signal),
    `activity:${entityType}:${limit}:${admin.revision}`,
    admin.handleError,
  );

  const entries = activity.data ?? [];
  const counts = useMemo(() => countBy(entries, SOURCES, (entry) => entry.source), [entries]);
  const visible = source === "all" ? entries : entries.filter((entry) => entry.source === source);

  return (
    <Panel
      title="Actividad"
      id="agents-activity"
      description="Cronología generada por el servidor. Es de solo lectura: nadie, tampoco Dot, puede modificarla ni borrarla."
    >
      <ul className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
        <li className="flex items-start gap-2 rounded-2xl bg-[var(--surface-soft)] p-3"><PenLine aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span><strong>Registrado por Dot:</strong> lo declara el agente (contactos, respuestas, entregas). El sistema no puede comprobarlo.</span></li>
        <li className="flex items-start gap-2 rounded-2xl bg-[var(--success-soft)] p-3 text-[var(--success-text)]"><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span><strong>Verificado por el servidor:</strong> hechos comprobados (aprobaciones, cobros, cambios de acceso).</span></li>
      </ul>

      <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto] md:items-end">
        <FilterChips<ActivitySource | "all">
          label="Filtrar por origen"
          value={source}
          onChange={setSource}
          options={[
            { id: "all", label: "Todo", count: counts.all },
            { id: "agent", label: "Registrado por Dot", count: counts.agent },
            { id: "server", label: "Verificado por el servidor", count: counts.server },
          ]}
        />
        <div>
          <label htmlFor="activity-entity" className={labelClass}>Entidad</label>
          <Select id="activity-entity" value={entityType} onChange={(event) => setEntityType(event.target.value as ActivityEntity | "")}>
            <option value="">Todas</option>
            {ENTITY_FILTERS.map((entity) => <option key={entity} value={entity}>{activityEntityLabel(entity)}</option>)}
          </Select>
        </div>
        <div>
          <label htmlFor="activity-limit" className={labelClass}>Mostrar</label>
          <Select id="activity-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
            {LIMITS.map((value) => <option key={value} value={value}>Últimas {value}</option>)}
          </Select>
        </div>
      </div>

      <ResourceView
        resource={activity}
        isEmpty={(list) => list.length === 0}
        empty={<EmptyState icon={History} title="Sin actividad para este filtro">Las acciones de Dot y tus decisiones quedarán registradas aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <EmptyState icon={History} title="Ninguna entrada de este origen" />
          : <ActivityTimeline entries={visible} agentNames={agentNames} />}
      </ResourceView>
    </Panel>
  );
}
