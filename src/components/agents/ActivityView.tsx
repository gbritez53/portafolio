import { useMemo, useState } from "react";
import { CircleCheck, History, PenLine } from "lucide-react";
import { ListFilter, ListTools } from "@/components/agents/ListTools";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityFeed, Disclosure } from "@/components/agents/compact";
import { EmptyState, Panel, ResourceView } from "@/components/agents/ui";
import { labelClass, Select } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { listActivity } from "@/lib/agents-admin-api";
import { activityHeadline, ACTIVITY_KIND_LABELS, activityClients, filterActivity, type ActivityKindId, type ActivityPeriod } from "@/lib/agents-admin/activity-presenter";
import { searchRecords, countBy } from "@/lib/agents-admin/filters";
import type { ActivitySource } from "@/types/agents";

const LIMITS = [100, 250, 500];
const SOURCES: ActivitySource[] = ["agent", "server"];
const KINDS = Object.keys(ACTIVITY_KIND_LABELS) as ActivityKindId[];
const PERIODS: Array<{ id: ActivityPeriod; label: string }> = [
  { id: "all", label: "Todo" },
  { id: "today", label: "Hoy" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
];

export function ActivityView({ admin, agents, agentNames }: AgentsViewProps) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(250);
  const [source, setSource] = useState<ActivitySource | "all">("all");
  const [period, setPeriod] = useState<ActivityPeriod>("all");
  const [client, setClient] = useState("");
  const [agentId, setAgentId] = useState("");
  const [kind, setKind] = useState<ActivityKindId | "">("");
  const activity = useAgentsResource(admin.enabled, (signal) => listActivity({ limit }, signal), `activity:${limit}:${admin.revision}`, admin.handleError);

  const entries = useMemo(() => activity.data ?? [], [activity.data]);
  const clients = useMemo(() => activityClients(entries), [entries]);
  const scoped = useMemo(() => filterActivity(entries, { client, agentId, kind, period }), [entries, client, agentId, kind, period]);
  const counts = useMemo(() => countBy(scoped, SOURCES, (entry) => entry.source), [scoped]);
  const matching = source === "all" ? scoped : scoped.filter((entry) => entry.source === source);
  const visible = searchRecords(matching, search, (entry) => [entry.clientName, entry.summary, activityHeadline(entry), entry.result]);
  const activeFilters = [client, agentId, kind].filter(Boolean).length;

  return (
    <Panel title="Actividad" id="agents-activity" description="Abre una acción para ver quién la registró y consultar la evidencia.">
      <div className="mb-3 space-y-2">
        <ListTools label="Buscar en actividad" search={search} setSearch={setSearch} placeholder="Cliente, acción o referencia"
          filtered={period !== "all" || source !== "all" || activeFilters > 0} visible={visible.length} total={entries.length}
          onReset={() => { setPeriod("all"); setSource("all"); setClient(""); setAgentId(""); setKind(""); }}>
          <ListFilter<ActivityPeriod> label="Periodo" value={period} onChange={setPeriod} options={PERIODS} />
          <ListFilter<ActivitySource | "all">
            label="Origen"
            value={source}
            onChange={setSource}
            options={[
              { id: "all", label: "Todo", count: counts.all },
              { id: "server", label: "Verificado", count: counts.server },
              { id: "agent", label: "Declarado por el agente", count: counts.agent },
            ]}
          />
        </ListTools>
        <Disclosure summary="Más filtros" meta={activeFilters ? `${activeFilters} activos` : `Últimos ${limit} registros`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="activity-client" className={labelClass}>Cliente</label>
              <Select id="activity-client" value={client} onChange={(event) => setClient(event.target.value)}>
                <option value="">Todos</option>
                {clients.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="activity-agent" className={labelClass}>Agente</label>
              <Select id="activity-agent" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
                <option value="">Todos</option>
                {agents.map((agent) => <option key={agent.id} value={agent.id}>{agentNames[agent.id]}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="activity-kind" className={labelClass}>Tipo</label>
              <Select id="activity-kind" value={kind} onChange={(event) => setKind(event.target.value as ActivityKindId | "")}>
                <option value="">Todos</option>
                {KINDS.map((id) => <option key={id} value={id}>{ACTIVITY_KIND_LABELS[id]}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="activity-limit" className={labelClass}>Historial consultado</label>
              <Select id="activity-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
                {LIMITS.map((value) => <option key={value} value={value}>Últimos {value} registros</option>)}
              </Select>
            </div>
          </div>
          <ul className="grid gap-2 text-xs sm:grid-cols-2">
            <li className="flex items-start gap-2"><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--success-text)]" /><span><strong>Verificado:</strong> hecho comprobado por el servidor (aprobaciones, cobros, accesos).</span></li>
            <li className="flex items-start gap-2"><PenLine aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span><strong>Declarado:</strong> lo registra el agente (contactos, envíos, entregas); el sistema no puede comprobarlo.</span></li>
          </ul>
        </Disclosure>
      </div>

      <ResourceView
        resource={activity}
        isEmpty={(list) => list.length === 0}
        empty={<EmptyState icon={History} title="Sin actividad todavía">Las acciones de los agentes y tus decisiones quedarán registradas aquí.</EmptyState>}
      >
        {() => visible.length === 0
          ? <p className="rounded-2xl border border-dashed border-[var(--line)] px-4 py-3 text-sm text-[var(--muted-strong)]">Ningún acontecimiento con estos filtros.</p>
          : <ActivityFeed entries={visible} agentNames={agentNames} />}
      </ResourceView>
    </Panel>
  );
}
