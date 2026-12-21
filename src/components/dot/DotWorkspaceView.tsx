import { CircleAlert, CheckCircle2, LogOut, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { useDotWorkspace } from "@/hooks/useDotWorkspace";
import type { DotSession } from "@/hooks/useDotSession";
import { formatDateTime } from "@/lib/dot/format";
import { ActivitySection } from "@/components/dot/ActivitySection";
import { InterventionsSection } from "@/components/dot/InterventionsSection";
import { MissionSection } from "@/components/dot/MissionSection";
import { OpportunitiesSection } from "@/components/dot/OpportunitiesSection";
import { OrdersSection } from "@/components/dot/OrdersSection";
import { QuotesSection } from "@/components/dot/QuotesSection";
import { PrioritiesStrip } from "@/components/dot/PrioritiesStrip";
import { FormFeedback } from "@/components/dot/ui";
import { EnvironmentIndicator } from "@/components/environment/EnvironmentIndicator";
import { AGENT_STATUS_LABELS } from "@/types/agents";

const NAV = [
  { id: "mision", label: "Misión" },
  { id: "oportunidades", label: "Oportunidades" },
  { id: "presupuestos", label: "Presupuestos" },
  { id: "aprobaciones", label: "Aprobaciones" },
  { id: "pedidos", label: "Pedidos y entregas" },
  { id: "intervenciones", label: "Intervenciones" },
  { id: "actividad", label: "Actividad" },
];

// Icon buttons of the sticky header: the text stays in the DOM (visible from sm, sr-only on mobile).
const HEADER_BUTTON =
  "inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-2.5 text-sm font-extrabold text-[var(--ink)] transition hover:bg-[var(--surface-muted)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#c9f568] disabled:cursor-not-allowed disabled:opacity-50 sm:px-3";

/** Espacio de trabajo de Dot: una sola pagina con secciones ancladas y un aviso global visible. */
export function DotWorkspaceView({ session, environment }: { session: DotSession; environment?: string }) {
  const workspace = useDotWorkspace(session.expire);
  const { data, notice } = workspace;
  const [logoutError, setLogoutError] = useState("");
  // Commercial name (Vera) for people; the internal id and handle stay unchanged.
  const agentName = data?.me.agent.label || data?.me.agent.displayName || "Dot";

  async function onLogout() {
    setLogoutError("");
    try {
      await session.logout();
    } catch (reason) {
      setLogoutError(reason instanceof Error ? reason.message : "No se pudo cerrar la sesión.");
    }
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--paper)]/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-2">
          <div className="min-w-0">
            <p className="hidden text-[0.65rem] font-extrabold uppercase tracking-[0.16em] text-[var(--muted-strong)] sm:block">Diseño Creativo · Espacio de trabajo</p>
            <h1 className="truncate font-[var(--font-display)] text-lg font-bold tracking-tight text-[var(--ink)] sm:text-xl">
              <span className="sr-only">Espacio de trabajo de </span>{agentName}
              {data && <span id="dot-estado-agente" className="ml-2 align-middle text-xs font-extrabold text-[var(--muted-strong)]">({AGENT_STATUS_LABELS[data.me.agent.status]})</span>}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <EnvironmentIndicator environment={environment} />
            <button id="dot-recargar" type="button" onClick={() => void workspace.reload()} disabled={workspace.loading} className={HEADER_BUTTON}>
              <RefreshCw aria-hidden className={`size-4 ${workspace.loading ? "animate-spin" : ""}`} /> <span className="sr-only sm:not-sr-only">{workspace.loading ? "Cargando…" : "Recargar datos"}</span>
            </button>
            <button id="dot-logout" type="button" onClick={() => void onLogout()} className={HEADER_BUTTON}>
              <LogOut aria-hidden className="size-4" /> <span className="sr-only sm:not-sr-only">Cerrar sesión</span>
            </button>
          </div>
        </div>
        <nav id="dot-navegacion" aria-label="Secciones del espacio de trabajo" className="mx-auto w-full max-w-6xl overflow-x-auto px-4 pb-2">
          <ul className="flex gap-2">
            {NAV.map((item) => (
              <li key={item.id}>
                <a id={`dot-nav-${item.id}`} href={`#${item.id}`} className="inline-flex min-h-8 items-center whitespace-nowrap rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-extrabold text-[var(--ink)] transition hover:bg-[var(--surface-muted)] focus-visible:outline-3 focus-visible:outline-[#c9f568]">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div id="dot-aviso" aria-live="polite" className="mx-auto w-full max-w-6xl px-4 empty:hidden">
          {notice && (
            <p
              role={notice.kind === "error" ? "alert" : "status"}
              className={`mb-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm font-bold ${notice.kind === "error"
                ? "border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)]"
                : "border-[var(--success-border)] bg-[var(--success-soft)] text-[var(--success-text)]"}`}
            >
              {notice.kind === "error" ? <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> : <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />}
              <span id="dot-aviso-texto" className="flex-1">{notice.kind === "error" ? "Error: " : "Hecho: "}{notice.message}</span>
              <button id="dot-aviso-cerrar" type="button" onClick={workspace.dismiss} aria-label="Cerrar aviso" className="shrink-0 rounded-full p-0.5 hover:bg-black/5">
                <X aria-hidden className="size-4" />
              </button>
            </p>
          )}
        </div>
      </header>

      <main id="dot-espacio" className="mx-auto w-full max-w-6xl space-y-10 px-4 py-5">
        {logoutError && <FormFeedback id="dot-logout" error={logoutError} success="" />}
        {workspace.loadError && (
          <FormFeedback id="dot-carga" error={`${workspace.loadError} Pulsa «Recargar datos» para intentarlo de nuevo.`} success="" />
        )}
        {!data ? (
          !workspace.loadError && <p id="dot-cargando" role="status" className="text-sm font-bold text-[var(--muted-strong)]">Cargando el espacio de trabajo…</p>
        ) : (
          <>
            <p id="dot-actualizado" className="text-xs font-bold text-[var(--muted-strong)]">Datos cargados del servidor: {formatDateTime(workspace.loadedAt)}</p>
            <PrioritiesStrip quotes={data.quotes} orders={data.orders} interventions={data.interventions} />
            <MissionSection me={data.me} />
            <OpportunitiesSection workspace={workspace} opportunities={data.opportunities} quotes={data.quotes} />
            <QuotesSection workspace={workspace} quotes={data.quotes} opportunities={data.opportunities} thresholdCents={data.me.mission.approvalThresholdCents} />
            <OrdersSection workspace={workspace} orders={data.orders} quotes={data.quotes} />
            <InterventionsSection workspace={workspace} interventions={data.interventions} opportunities={data.opportunities} quotes={data.quotes} orders={data.orders} />
            <ActivitySection activity={data.activity} agentName={agentName} />
          </>
        )}
      </main>
    </div>
  );
}
