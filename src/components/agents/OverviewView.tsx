import { useState, type ReactNode } from "react";
import { BellRing, Bot, FileText, Inbox, UserPlus, type LucideIcon } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { ActivityTimeline, Badge, EmptyState, InlineError, Panel, ProgressBar, ProgressRing, ResourceView, SimulatedBlock, smallButtonClass, smallPrimaryButtonClass, Stat, type Tone } from "@/components/agents/ui";
import { FinanceDialog, labelClass, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource } from "@/hooks/useAgentsAdmin";
import { accessAction, listInterventions, resolveIntervention } from "@/lib/agents-admin-api";
import { formatCents, formatDateTime, formatRate } from "@/lib/agents-admin/format";
import { activityEntityLabel } from "@/lib/agents-admin/filters";
import { goalProgress } from "@/lib/agents-admin/progress";
import { AGENT_STATUS_LABELS, INTERVENTION_URGENCY_LABELS, type AgentIntervention, type AgentStatus } from "@/types/agents";

const accessTone: Record<AgentStatus, Tone> = { pending: "warning", active: "success", suspended: "danger" };

type OpenView = "quotes" | "settings";

export function OverviewView({ admin, agentNames, showToast, onOpen }: AgentsViewProps & { onOpen: (view: OpenView) => void }) {
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState("");

  const registerDot = async () => {
    setRegistering(true);
    const result = await admin.run(() => accessAction("ensure"));
    setRegistering(false);
    if (result.ok) showToast("Dot registrado. Genera su invitación en Configuración.");
    else setRegisterError(result.error);
  };

  return (
    <ResourceView
      resource={admin.overview}
      isEmpty={(overview) => overview.agents.length === 0}
      empty={
        <EmptyState
          icon={Bot}
          title="Todavía no hay agentes registrados"
          action={
            <div className="space-y-2">
              <button type="button" onClick={() => void registerDot()} disabled={registering} className={smallPrimaryButtonClass}>
                <UserPlus aria-hidden="true" className="size-4" /> {registering ? "Registrando…" : "Registrar a Dot"}
              </button>
              <InlineError message={registerError} />
            </div>
          }
        >
          Registra a Dot para crear su acceso al espacio /dot. Hasta que canjee una invitación no podrá entrar.
        </EmptyState>
      }
    >
      {(overview) => {
        const totals = overview.totals;
        const progress = goalProgress(totals);
        return (
          <div className="space-y-4">
            <section aria-labelledby="agents-goal-title" className="relative isolate overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#2e3127_0%,#171917_55%,#0e0f0c_100%)] p-5 text-white shadow-[0_14px_38px_rgba(23,25,23,0.22)] sm:p-6">
              <div className="absolute -bottom-24 -left-16 -z-10 size-64 rounded-full border-[40px] border-[#c9f568]/10" />
              <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
                <ProgressRing percent={progress.percent} label="Progreso hacia el objetivo con cobros reales" />
                <div className="w-full space-y-2 text-center sm:text-left">
                  <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#c9f568]">Objetivo económico</p>
                  <h2 id="agents-goal-title" className="font-display text-2xl font-bold tracking-[-0.03em] sm:text-3xl">
                    {formatCents(progress.collectedCents)} <span className="text-white/60">de {formatCents(progress.goalCents)}</span>
                  </h2>
                  <p className="text-sm text-white/75">
                    {progress.percent === null ? "No hay objetivo configurado." : progress.reached ? "Objetivo alcanzado con cobros reales." : `Faltan ${formatCents(progress.remainingCents)} para el objetivo.`}
                  </p>
                  <p className="text-xs text-white/55">Solo cuentan cobros reales confirmados, descontando devoluciones. Los pagos simulados nunca suman.</p>
                </div>
              </div>
            </section>

            {(overview.pending.approvals > 0 || overview.pending.interventions > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {overview.pending.approvals > 0 && (
                  <Callout icon={FileText} title={`${overview.pending.approvals} ${overview.pending.approvals === 1 ? "presupuesto espera" : "presupuestos esperan"} tu aprobación`}>
                    <button type="button" onClick={() => onOpen("quotes")} className={smallPrimaryButtonClass}>Abrir bandeja de aprobaciones</button>
                  </Callout>
                )}
                {overview.pending.interventions > 0 && (
                  <Callout icon={BellRing} title={`${overview.pending.interventions} ${overview.pending.interventions === 1 ? "intervención abierta" : "intervenciones abiertas"}`}>
                    <a href="#agents-interventions" className={smallButtonClass}>Ver intervenciones</a>
                  </Callout>
                )}
              </div>
            )}

            <Panel title="Métricas reales" description="Calculadas por el servidor solo con operaciones reales." id="agents-metrics">
              <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-5">
                <Stat label="Total cobrado" value={formatCents(totals.collectedCents)} />
                <Stat label="Presupuestos enviados" value={totals.quotesSent} />
                <Stat label="Ventas cerradas" value={totals.salesClosed} />
                <Stat label="Ingresos pendientes" value={formatCents(totals.pendingIncomeCents)} />
                <Stat label="Tasa de conversión" value={formatRate(totals.conversionRate)} hint={totals.conversionRate === null ? "Sin presupuestos enviados" : undefined} />
                <Stat label="Trabajos en curso" value={totals.jobsInProgress} />
                <Stat label="Trabajos entregados" value={totals.jobsDelivered} />
                <Stat label="Comisiones" value={formatCents(totals.commissionsCents)} />
                <Stat label="Gastos" value={formatCents(totals.expensesCents)} />
                <Stat label="Margen estimado" value={formatCents(totals.marginCents)} hint="Cobrado − comisiones − gastos" />
              </dl>
            </Panel>

            <SimulatedBlock label={overview.simulated.label}>
              <dl className="grid grid-cols-2 gap-2.5 sm:max-w-md">
                <Stat label="Cobrado en pruebas" value={formatCents(overview.simulated.collectedCents)} />
                <Stat label="Cobros de prueba" value={overview.simulated.payments} />
              </dl>
            </SimulatedBlock>

            <Panel title="Agentes registrados" description="Sin un estado en tiempo real: se muestra la última actividad registrada." id="agents-list">
              <ul className="grid gap-3 lg:grid-cols-2">
                {overview.agents.map((agent) => {
                  const own = goalProgress(agent.metrics);
                  return (
                    <li key={agent.id} className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-2 font-extrabold text-[var(--ink)]"><Bot aria-hidden="true" className="size-4" /> {agent.displayName} <span className="text-xs font-bold text-[var(--muted-strong)]">@{agent.handle}</span></p>
                        <Badge tone={accessTone[agent.status]}>Acceso: {AGENT_STATUS_LABELS[agent.status]}</Badge>
                      </div>
                      <dl className="grid grid-cols-2 gap-2 text-sm">
                        <div><dt className="text-xs font-bold text-[var(--muted-strong)]">Última actividad</dt><dd className="font-bold text-[var(--ink)]">{agent.lastActivityAt ? formatDateTime(agent.lastActivityAt) : "Sin actividad registrada"}</dd></div>
                        <div><dt className="text-xs font-bold text-[var(--muted-strong)]">Último acceso</dt><dd className="font-bold text-[var(--ink)]">{agent.lastSeenAt ? formatDateTime(agent.lastSeenAt) : "Nunca"}</dd></div>
                        <div><dt className="text-xs font-bold text-[var(--muted-strong)]">Sesiones abiertas</dt><dd className="font-bold text-[var(--ink)]">{agent.activeSessions}</dd></div>
                        <div><dt className="text-xs font-bold text-[var(--muted-strong)]">Cobrado (real)</dt><dd className="font-bold text-[var(--ink)]">{formatCents(agent.metrics.collectedCents)} de {formatCents(agent.metrics.goalCents)}</dd></div>
                      </dl>
                      {own.percent !== null && <ProgressBar percent={own.percent} label={`Progreso de ${agent.displayName} hacia su objetivo`} />}
                      {agent.status !== "active" && (
                        <button type="button" onClick={() => onOpen("settings")} className={smallButtonClass}>Gestionar acceso</button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Panel>

            <InterventionsPanel admin={admin} agentNames={agentNames} showToast={showToast} />

            <Panel title="Actividad reciente" description="Las 20 últimas entradas del historial del servidor." id="agents-recent">
              {overview.recentActivity.length === 0
                ? <EmptyState icon={Inbox} title="Sin actividad todavía">Cuando Dot o tú registréis operaciones aparecerán aquí.</EmptyState>
                : <ActivityTimeline entries={overview.recentActivity} agentNames={agentNames} />}
            </Panel>
          </div>
        );
      }}
    </ResourceView>
  );
}

function Callout({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-center gap-2 font-extrabold text-[var(--warning-text)]"><Icon aria-hidden="true" className="size-4 shrink-0" /> {title}</p>
      {children}
    </div>
  );
}

function InterventionsPanel({ admin, agentNames, showToast }: Pick<AgentsViewProps, "admin" | "agentNames" | "showToast">) {
  const interventions = useAgentsResource(admin.enabled, (signal) => listInterventions({ status: "open" }, signal), `interventions:${admin.revision}`, admin.handleError);
  const [resolving, setResolving] = useState<AgentIntervention | null>(null);

  return (
    <Panel title="Intervenciones solicitadas" description="Peticiones de ayuda de los agentes que esperan tu respuesta." id="agents-interventions">
      <ResourceView
        resource={interventions}
        isEmpty={(list) => list.length === 0}
        empty={<EmptyState icon={BellRing} title="No hay intervenciones abiertas" />}
      >
        {(list) => (
          <ul className="space-y-2">
            {list.map((item) => (
              <li key={item.id} className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={item.urgency === "high" ? "danger" : "neutral"}>{INTERVENTION_URGENCY_LABELS[item.urgency]}</Badge>
                    <span className="text-xs font-bold text-[var(--muted-strong)]">{agentNames[item.agentId] ?? "Agente"} · {formatDateTime(item.createdAt)}{item.entityType ? ` · ${activityEntityLabel(item.entityType)}` : ""}</span>
                  </div>
                  <p className="whitespace-pre-line break-words text-sm text-[var(--ink)]">{item.message}</p>
                </div>
                <button type="button" onClick={() => setResolving(item)} className={smallPrimaryButtonClass}>Responder</button>
              </li>
            ))}
          </ul>
        )}
      </ResourceView>
      {resolving && (
        <ResolveDialog
          intervention={resolving}
          onClose={() => setResolving(null)}
          onSubmit={async (resolution) => {
            const result = await admin.run(() => resolveIntervention({ id: resolving.id, expectedVersion: resolving.version, resolution }));
            if (result.ok) {
              setResolving(null);
              showToast("Intervención resuelta");
            }
            return result.ok ? "" : result.error;
          }}
        />
      )}
    </Panel>
  );
}

function ResolveDialog({ intervention, onClose, onSubmit }: { intervention: AgentIntervention; onClose: () => void; onSubmit: (resolution: string) => Promise<string> }) {
  const [resolution, setResolution] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <FinanceDialog title="Responder intervención" eyebrow="Agentes" onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!resolution.trim()) return setError("Escribe la respuesta para el agente.");
          setSaving(true);
          setError(await onSubmit(resolution.trim()));
          setSaving(false);
        }}
      >
        <p className="whitespace-pre-line rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">{intervention.message}</p>
        <div>
          <label htmlFor="intervention-resolution" className={labelClass}>Respuesta</label>
          <textarea id="intervention-resolution" required maxLength={2000} rows={4} value={resolution} onChange={(event) => setResolution(event.target.value)} className={`${inputClass} min-h-28 py-3`} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">El agente verá esta respuesta en su espacio.</p>
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : "Marcar como resuelta"}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}
