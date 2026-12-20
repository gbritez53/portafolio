import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Activity, Clock, Copy, FileText, Gauge, Lock, Package, RefreshCw, Settings, ShieldAlert, Target, Users, Wallet, type LucideIcon } from "lucide-react";
import { ActivityView } from "@/components/agents/ActivityView";
import { OpportunitiesView } from "@/components/agents/OpportunitiesView";
import { OrdersView } from "@/components/agents/OrdersView";
import { OverviewView } from "@/components/agents/OverviewView";
import { QuotesView } from "@/components/agents/QuotesView";
import { SalesView } from "@/components/agents/SalesView";
import { SettingsView } from "@/components/agents/SettingsView";
import { primaryButtonClass, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { headerButtonClass } from "@/components/passwords/PasswordsHeader";
import { Toast } from "@/components/passwords/Toast";
import { VaultCard } from "@/components/vault/VaultCard";
import { VaultGate } from "@/components/vault/VaultGate";
import { useAgentsAdmin, type AgentsAdmin } from "@/hooks/useAgentsAdmin";
import type { UserVaultAccess } from "@/hooks/useUserVault";
import type { OwnerForbidden } from "@/lib/agents-admin/errors";
import { agentLabel, type AgentOverview, type OwnerOverview } from "@/types/agents";

/** Lo que reciben todas las vistas de la seccion. */
export interface AgentsViewProps {
  admin: AgentsAdmin;
  agents: AgentOverview[];
  agentNames: Record<string, string>;
  showToast: (message: string) => void;
  /** Deployment decided by the server ("production", "preview", ...): anything but production shows test data first. */
  environment?: string;
}

export type ViewId = "overview" | "opportunities" | "quotes" | "orders" | "sales" | "activity" | "settings";

const views: Array<{ id: ViewId; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Resumen", icon: Gauge },
  { id: "opportunities", label: "Oportunidades", icon: Target },
  { id: "quotes", label: "Presupuestos", icon: FileText },
  { id: "orders", label: "Pedidos", icon: Package },
  { id: "sales", label: "Ventas", icon: Wallet },
  { id: "activity", label: "Actividad", icon: Activity },
  { id: "settings", label: "Configuración", icon: Settings },
];

// Solo el propietario configurado en el servidor (AGENTS_OWNER_USER_ID) ve los datos: la boveda abierta no basta.
export function AgentsPage({ userVault, active, environment }: { userVault: UserVaultAccess; active: boolean; environment?: string }) {
  return (
    <VaultGate userVault={userVault} section="Agentes">
      {(switchUser) => userVault.active && (
        <AgentsWorkspace key={userVault.active.id} active={active} userVault={userVault} onSwitchUser={switchUser} environment={environment} />
      )}
    </VaultGate>
  );
}

function AgentsWorkspace({ active, userVault, onSwitchUser, environment }: { active: boolean; userVault: UserVaultAccess; onSwitchUser: () => void; environment?: string }) {
  const admin = useAgentsAdmin(active, userVault.handleSessionError);
  const [view, setView] = useState<ViewId>("overview");
  const [toast, setToast] = useState("");
  const toastTimeout = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimeout.current) window.clearTimeout(toastTimeout.current);
    toastTimeout.current = window.setTimeout(() => setToast(""), 2_600);
  }, []);

  const agents = useMemo(() => admin.overview.data?.agents ?? [], [admin.overview.data]);
  const agentNames = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.id, agentLabel(agent)])), [agents]);

  if (admin.forbidden) {
    return <OwnerOnly forbidden={admin.forbidden} onRetry={admin.retryAccess} onSwitchUser={onSwitchUser} />;
  }

  const pendingApprovals = admin.overview.data?.pending.approvals ?? 0;
  const viewProps: AgentsViewProps = { admin, agents, agentNames, showToast, environment };

  return (
    <div className="space-y-4">
      <header className="relative isolate flex items-center justify-between gap-3 overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#2e3127_0%,#171917_55%,#0e0f0c_100%)] px-4 py-2.5 text-white shadow-[0_10px_28px_rgba(23,25,23,0.22)] sm:px-6">
        <div className="absolute -right-10 -top-16 -z-10 size-36 rounded-full border-[24px] border-[#c9f568]/10" />
        <h1 className="min-w-0 truncate font-display text-xl font-bold tracking-[-0.03em]">
          Agentes <span className="text-sm font-bold text-white/60">· {userVault.active?.name ?? "Gabriel"}</span>
        </h1>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={admin.refresh} aria-label="Actualizar" title="Actualizar" className={headerButtonClass}>
            <RefreshCw aria-hidden="true" className={`size-4 ${admin.overview.loading ? "animate-spin" : ""}`} /> <span className="hidden sm:inline">Actualizar</span>
          </button>
          <button type="button" onClick={onSwitchUser} aria-label="Cambiar de usuario" title="Cambiar de usuario" className={headerButtonClass}>
            <Users aria-hidden="true" className="size-4" /> <span className="hidden md:inline">Cambiar de usuario</span>
          </button>
          <button type="button" onClick={userVault.lock} aria-label="Bloquear" title="Bloquear" className={headerButtonClass}>
            <Lock aria-hidden="true" className="size-4" /> <span className="hidden md:inline">Bloquear</span>
          </button>
        </div>
      </header>

      <ViewTabs value={view} onChange={setView} counts={admin.overview.data?.tabCounts} pendingApprovals={pendingApprovals} environment={environment} />

      <div role="tabpanel" id={`agents-panel-${view}`} aria-labelledby={`agents-tab-${view}`} tabIndex={-1} className="outline-none">
        {view === "overview" && <OverviewView {...viewProps} onOpen={setView} />}
        {view === "opportunities" && <OpportunitiesView {...viewProps} />}
        {view === "quotes" && <QuotesView {...viewProps} />}
        {view === "orders" && <OrdersView {...viewProps} />}
        {view === "sales" && <SalesView {...viewProps} />}
        {view === "activity" && <ActivityView {...viewProps} />}
        {view === "settings" && <SettingsView {...viewProps} />}
      </div>

      <Toast message={toast} />
    </div>
  );
}

/** Pestanas de las vistas (patron tablist: flechas, Inicio y Fin). En movil se desplazan en horizontal. */
export function ViewTabs({ value, onChange, counts, pendingApprovals, environment }: {
  value: ViewId;
  onChange: (view: ViewId) => void;
  counts?: OwnerOverview["tabCounts"];
  pendingApprovals: number;
  environment?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const test = environment === "preview" || environment === "development";
  const totals: Partial<Record<ViewId, number>> = {
    opportunities: counts?.opportunities,
    quotes: counts?.quotes,
    orders: counts?.orders,
    sales: test ? counts?.testSales : environment === "production" ? counts?.sales : undefined,
    activity: counts?.activity,
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = views.findIndex((item) => item.id === value);
    const next =
      event.key === "ArrowRight" ? (index + 1) % views.length
      : event.key === "ArrowLeft" ? (index - 1 + views.length) % views.length
      : event.key === "Home" ? 0
      : event.key === "End" ? views.length - 1
      : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(views[next].id);
    refs.current[views[next].id]?.focus();
  };

  return (
    <div role="tablist" aria-label="Vistas de Agentes" onKeyDown={onKeyDown} className="relative -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {views.map(({ id, label, icon: Icon }) => {
        const selected = id === value;
        const total = totals[id] ?? 0;
        const qualifier = id === "sales" ? (test ? "de prueba" : "reales") : "en total";
        return (
          <button
            key={id}
            ref={(element) => { refs.current[id] = element; }}
            type="button"
            role="tab"
            id={`agents-tab-${id}`}
            aria-selected={selected}
            aria-controls={`agents-panel-${id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(id)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-extrabold transition ${
              selected ? "border-[#cdbbff] bg-[#cdbbff] text-[#171917] shadow-[0_7px_18px_rgba(140,110,230,0.25)]" : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-muted)]"
            }`}
          >
            <Icon aria-hidden="true" className="size-4" />
            {label}
            {total > 0 && (
              <span title={`${label} ${qualifier} · ${total}`}
                className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-extrabold tabular-nums ${
                  selected ? "bg-[#171917] text-[#c9f568]" : "bg-[#c9f568] text-[#171917]"
                }`}>
                {total}<span className="sr-only"> {qualifier}</span>
              </span>
            )}
            {id === "quotes" && pendingApprovals > 0 && (
              <span title="Pendientes de aprobación" className="inline-flex h-5 items-center gap-1 rounded-full bg-[#ffe099] px-1.5 text-[11px] tabular-nums text-[#432900]">
                <Clock aria-hidden="true" className="size-3" />
                {pendingApprovals}
                <span className="sr-only"> {pendingApprovals === 1 ? "pendiente" : "pendientes"} de aprobación</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** 403 del servidor: la seccion es del propietario. Con el propietario sin configurar, se muestra el id para configurarlo. */
function OwnerOnly({ forbidden, onRetry, onSwitchUser }: { forbidden: OwnerForbidden; onRetry: () => void; onSwitchUser: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!forbidden.userId) return;
    try {
      await navigator.clipboard.writeText(forbidden.userId);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <VaultCard icon={ShieldAlert} eyebrow="Agentes" title="Sección reservada al propietario">
      <div className="space-y-4 text-sm text-[var(--ink)]">
        <p>Esta sección solo está disponible para el propietario de Diseño Creativo. El servidor lo comprueba en cada petición; desbloquear la bóveda no es suficiente.</p>
        <p role="alert" className="rounded-xl bg-[var(--warning-soft)] px-3 py-2 font-bold text-[var(--warning-text)]">{forbidden.message}</p>
        {forbidden.reason === "owner_not_configured" && forbidden.userId && (
          <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-4">
            <p className="font-extrabold">Si eres el propietario, configura el servidor:</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Copia tu id de usuario.</li>
              <li>Define <code className="rounded bg-[var(--surface-muted)] px-1 font-mono text-xs">AGENTS_OWNER_USER_ID</code> con ese valor en el servidor.</li>
              <li>Reinicia el servidor y pulsa «Comprobar de nuevo».</li>
            </ol>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code aria-label="Tu id de usuario" className="block min-w-0 flex-1 select-all break-all rounded-xl bg-[var(--surface)] px-3 py-2 font-mono text-xs">{forbidden.userId}</code>
              <button type="button" onClick={() => void copy()} className={secondaryButtonClass}>
                <Copy aria-hidden="true" className="size-4" /> {copied ? "Copiado" : "Copiar id"}
              </button>
            </div>
            <p role="status" className="sr-only">{copied ? "Id copiado al portapapeles." : ""}</p>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onRetry} className={primaryButtonClass}>
            <RefreshCw aria-hidden="true" className="size-4" /> Comprobar de nuevo
          </button>
          <button type="button" onClick={onSwitchUser} className={secondaryButtonClass}>
            <Users aria-hidden="true" className="size-4" /> Cambiar de usuario
          </button>
        </div>
      </div>
    </VaultCard>
  );
}
