import { useState, type ReactNode } from "react";
import { AlertTriangle, Ban, Bot, Check, Copy, KeyRound, LogOut, Plug, Plus, Power, ReceiptText, RotateCcw, ScrollText, ShieldCheck, UserPlus } from "lucide-react";
import type { AgentsViewProps } from "@/components/agents/AgentsPage";
import { Disclosure } from "@/components/agents/compact";
import { Badge, EmptyState, ErrorState, InlineError, Panel, ResourceView, smallButtonClass, smallPrimaryButtonClass, type Tone } from "@/components/agents/ui";
import { FinanceDialog, inputClass, labelClass, primaryButtonClass, Select, secondaryButtonClass } from "@/components/finances/FinanceDialog";
import { useAgentsResource, type Resource } from "@/hooks/useAgentsAdmin";
import {
  accessAction,
  createExpense,
  createInstruction,
  getAccess,
  getSettings,
  listExpenses,
  listInstructions,
  listIntegrations,
  updateInstruction,
  verifyIntegration,
  updateSettings,
  type AccessAction,
  type AccessAgent,
  type AccessReport,
  type AccessResult,
} from "@/lib/agents-admin-api";
import { autonomyExplanation } from "@/lib/agents/engagements";
import { bpsToInput, centsToInput, formatCents, formatDateTime, formatDay, parseEurosInput, parsePercentToBps } from "@/lib/agents-admin/format";
import { AGENT_ACCESS_NOTE, AGENT_STATUS_LABELS, agentLabel, type AgentInstruction, type AgentSettings, type AgentStatus, type IntegrationState, type IntegrationStatus } from "@/types/agents";

const accessTone: Record<AgentStatus, Tone> = { pending: "warning", active: "success", suspended: "danger" };
const integrationTone: Record<IntegrationState, Tone> = {
  local_only: "simulated",
  disabled: "neutral",
  not_configured: "neutral",
  not_connected: "neutral",
  test_configured: "warning",
  test_verified: "success",
  live_configured: "success",
  config_error: "danger",
};

type Invitation = NonNullable<AccessResult["invitation"]>;

export function SettingsView({ admin, showToast }: AgentsViewProps) {
  const access = useAgentsResource(admin.enabled, getAccess, `access:${admin.revision}`, admin.handleError);
  const integrations = useAgentsResource(admin.enabled, listIntegrations, `integrations:${admin.revision}`, admin.handleError);
  const [selectedId, setSelectedId] = useState("");
  // Si el agente elegido deja de existir se vuelve al primero.
  const accessAgents = access.data?.agents ?? [];
  const agent = accessAgents.find((item) => item.id === selectedId) ?? accessAgents[0] ?? null;
  const [ensuring, setEnsuring] = useState(false);
  const [ensureError, setEnsureError] = useState("");
  const integrationErrors = (integrations.data ?? []).filter((item) => item.status === "config_error");

  const enableDot = async () => {
    setEnsuring(true);
    const result = await admin.run(() => accessAction("ensure"));
    setEnsuring(false);
    if (result.ok) showToast("Dot registrado. Genera ahora su invitación.");
    else setEnsureError(result.error);
  };

  return (
    <div className="space-y-4">
      <p role="note" className="flex items-start gap-2 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-4 text-sm font-bold text-[var(--warning-text)]">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {access.data?.note ?? AGENT_ACCESS_NOTE}
      </p>
      {integrationErrors.length > 0 && (
        <p role="alert" className="flex items-start gap-2 rounded-2xl border border-[var(--danger-border-soft)] bg-[var(--danger-soft)] p-4 text-sm font-bold text-[var(--danger-text)]">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> Error de configuración en {integrationErrors.map((item) => item.name).join(", ")}. Revisa «Integraciones».
        </p>
      )}

      <ResourceView
        resource={access}
        isEmpty={(report) => report.agents.length === 0}
        empty={
          <EmptyState
            icon={Bot}
            title="Dot todavía no está registrado"
            action={
              <div className="space-y-2">
                <button type="button" onClick={() => void enableDot()} disabled={ensuring} className={smallPrimaryButtonClass}><UserPlus aria-hidden="true" className="size-4" /> {ensuring ? "Registrando…" : "Habilitar a Dot"}</button>
                <InlineError message={ensureError} />
              </div>
            }
          >
            Regístralo para poder generar su invitación de acceso a /dot.
          </EmptyState>
        }
      >
        {(report) => agent && (
          <Panel title="Configuración" description={`Ajustes de ${agentLabel(agent)}. Abre cada apartado para verlo o cambiarlo.`} id="agents-settings">
            {report.agents.length > 1 && (
              <div className="mb-3 max-w-xs">
                <label htmlFor="settings-agent" className={labelClass}>Agente</label>
                <Select id="settings-agent" value={agent.id} onChange={(event) => setSelectedId(event.target.value)}>
                  {report.agents.map((item) => <option key={item.id} value={item.id}>{agentLabel(item)}</option>)}
                </Select>
              </div>
            )}
            {agent.status !== "active" && (
              <p className="mb-3 flex items-start gap-2 rounded-2xl bg-[var(--surface-muted)] p-3 text-sm font-bold text-[var(--ink)]">
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> Acceso de {agentLabel(agent)}: {AGENT_STATUS_LABELS[agent.status]}.
              </p>
            )}
            <AgentSettingsSections key={agent.id} agent={agent} admin={admin} showToast={showToast} integrations={integrations} permissions={report.permissions} />
          </Panel>
        )}
      </ResourceView>
    </div>
  );
}

/** The seven sections, in the requested order, each closed by default. Settings are read once for both forms. */
function AgentSettingsSections({ agent, admin, showToast, integrations, permissions }: PanelProps & {
  agent: AccessAgent;
  integrations: Resource<IntegrationStatus[]>;
  permissions: AccessReport["permissions"];
}) {
  const settings = useAgentsResource(admin.enabled, (signal) => getSettings(agent.id, signal), `settings:${agent.id}:${admin.revision}`, admin.handleError);
  return (
    <div className="space-y-2.5">
      <Disclosure summary="Accesos y seguridad" meta={<Badge tone={accessTone[agent.status]}>{AGENT_STATUS_LABELS[agent.status]}</Badge>}>
        <AccessPanel agent={agent} admin={admin} showToast={showToast} />
      </Disclosure>
      <Disclosure summary="Objetivos y límites" meta={settings.data ? `Aprobación desde ${formatCents(settings.data.approvalThresholdCents)}` : undefined}>
        <p className="text-sm text-[var(--muted-strong)]">{agentLabel(agent)} los ve en su espacio, pero no puede cambiarlos.</p>
        <ResourceView resource={settings} isEmpty={() => false} empty={null}>
          {(data) => <MissionForm key={`${data.agentId}:${data.version}`} settings={data} admin={admin} showToast={showToast} />}
        </ResourceView>
      </Disclosure>
      <Disclosure summary="Instrucciones operativas">
        <InstructionsPanel agentId={agent.id} admin={admin} showToast={showToast} />
      </Disclosure>
      <Disclosure summary="Preferencias comerciales" meta={agentLabel(agent)}>
        <ResourceView resource={settings} isEmpty={() => false} empty={null}>
          {(data) => (
            <div className="space-y-5">
              <CommercialNameForm key={`${agent.id}:${agent.commercialName}:${data.version}`} agent={agent} settings={data} admin={admin} showToast={showToast} />
              <CommercialPrefsPanel key={agent.id} settings={data} admin={admin} showToast={showToast} />
            </div>
          )}
        </ResourceView>
      </Disclosure>
      <Disclosure summary="Integraciones">
        <IntegrationsPanel integrations={integrations} admin={admin} showToast={showToast} />
      </Disclosure>
      <Disclosure summary="Gastos">
        <ExpensesPanel agentId={agent.id} admin={admin} showToast={showToast} />
      </Disclosure>
      <Disclosure summary="Permisos">
        <p className="text-sm text-[var(--muted-strong)]">Lo que el servidor permite y bloquea a los agentes. No se puede cambiar desde aquí.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <PermissionList title="Puede" items={permissions.allowed} allowed />
          <PermissionList title="No puede" items={permissions.denied} allowed={false} />
        </div>
      </Disclosure>
    </div>
  );
}

/** Commercial alias (S2/S8): what clients and panels see. '' keeps the internal name; the handle never changes. */
function CommercialNameForm({ agent, settings, admin, showToast }: PanelProps & { agent: AccessAgent; settings: AgentSettings }) {
  const [name, setName] = useState(agent.commercialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const commercialName = name.trim();
        if (commercialName.length > COMMERCIAL_NAME_MAX) return setError(`El nombre comercial admite hasta ${COMMERCIAL_NAME_MAX} caracteres.`);
        setSaving(true);
        // admin.run reloads the overview afterwards, so every panel shows the new name.
        const result = await admin.run(() => updateSettings({ agentId: agent.id, expectedVersion: settings.version, commercialName }));
        setSaving(false);
        if (result.ok) {
          setError("");
          showToast(commercialName ? "Nombre comercial guardado" : "Nombre comercial eliminado");
        } else {
          setError(result.error);
        }
      }}
    >
      <div className="max-w-md">
        <label htmlFor={`commercial-name-${agent.id}`} className={labelClass}>Nombre comercial</label>
        <input id={`commercial-name-${agent.id}`} maxLength={COMMERCIAL_NAME_MAX} value={name} onChange={(event) => setName(event.target.value)} placeholder={agent.displayName} className={inputClass} />
        <p className="mt-1 text-xs text-[var(--muted-strong)]">Dot es el identificador interno; el nombre comercial es el que ven los clientes y los paneles.</p>
        <p className="mt-0.5 text-xs text-[var(--muted-strong)]">Vacío: se muestra «{agent.displayName}».</p>
      </div>
      <InlineError message={error} />
      <button type="submit" disabled={saving} className={`${primaryButtonClass} w-full sm:w-auto`}>{saving ? "Guardando…" : "Guardar nombre"}</button>
    </form>
  );
}

const COMMERCIAL_NAME_MAX = 40;
const COMMERCIAL_TEXT_MAX = 2000;

/**
 * Keeps a version-conflict message visible across the reload: the form below remounts with the fresh settings
 * (keyed by version), as the other settings forms do, so the message lives one level up.
 */
function CommercialPrefsPanel({ settings, admin, showToast }: PanelProps & { settings: AgentSettings }) {
  const [conflict, setConflict] = useState("");
  return (
    <div className="space-y-3 border-t border-[var(--line)] pt-4">
      {conflict && <ErrorState message={conflict} />}
      <CommercialPrefsForm
        key={`${settings.agentId}:${settings.version}`}
        settings={settings}
        admin={admin}
        showToast={(message) => {
          setConflict("");
          showToast(message);
        }}
        onConflict={setConflict}
      />
    </div>
  );
}

/** Commercial preferences (S12): what the agent follows below the approval limit. Goal and limit are shown read-only. */
export function CommercialPrefsForm({ settings, admin, showToast, onConflict }: PanelProps & { settings: AgentSettings; onConflict: (message: string) => void }) {
  const prefs = settings.commercialPrefs;
  const [launchStrategy, setLaunchStrategy] = useState(prefs.launchStrategy);
  const [pricingGuidelines, setPricingGuidelines] = useState(prefs.pricingGuidelines);
  const [preferSmallQuickJobs, setPreferSmallQuickJobs] = useState(prefs.preferSmallQuickJobs);
  const [freePricingNoMinimum, setFreePricingNoMinimum] = useState(prefs.freePricingNoMinimum);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const id = (name: string) => `commercial-${name}-${settings.agentId}`;

  return (
    <form
      className="space-y-4"
      aria-labelledby={id("prefs-title")}
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        const commercialPrefs = { launchStrategy: launchStrategy.trim(), pricingGuidelines: pricingGuidelines.trim(), preferSmallQuickJobs, freePricingNoMinimum };
        const result = await admin.run(() => updateSettings({ agentId: settings.agentId, expectedVersion: settings.version, commercialPrefs }));
        setSaving(false);
        if (result.ok) {
          setError("");
          showToast("Preferencias comerciales guardadas");
        } else if (result.conflict) {
          onConflict(result.error);
        } else {
          setError(result.error);
        }
      }}
    >
      <h3 id={id("prefs-title")} className="text-sm font-extrabold text-[var(--ink)]">Preferencias comerciales</h3>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Info label="Objetivo económico">{formatCents(settings.goalCents)}</Info>
        <Info label="Límite de aprobación">{formatCents(settings.approvalThresholdCents)}</Info>
      </dl>
      <p className="rounded-2xl bg-[var(--surface-muted)] p-3 text-sm text-[var(--ink)]">
        <span className="font-extrabold">Regla de autonomía que ve el agente:</span> {autonomyExplanation(settings.approvalThresholdCents)}
      </p>
      <p className="text-xs text-[var(--muted-strong)]">El objetivo y el límite se cambian en «Objetivos y límites».</p>
      <div>
        <label htmlFor={id("strategy")} className={labelClass}>Estrategia comercial de lanzamiento</label>
        <textarea id={id("strategy")} maxLength={COMMERCIAL_TEXT_MAX} rows={4} value={launchStrategy} onChange={(event) => setLaunchStrategy(event.target.value)} className={`${inputClass} min-h-28 py-3`} />
      </div>
      <div>
        <label htmlFor={id("pricing")} className={labelClass}>Orientaciones de precios</label>
        <textarea id={id("pricing")} maxLength={COMMERCIAL_TEXT_MAX} rows={4} value={pricingGuidelines} onChange={(event) => setPricingGuidelines(event.target.value)} className={`${inputClass} min-h-28 py-3`} />
      </div>
      <div className="space-y-2">
        <label htmlFor={id("small")} className="flex min-h-10 items-start gap-2 text-sm font-bold text-[var(--ink)]">
          <input id={id("small")} type="checkbox" checked={preferSmallQuickJobs} onChange={(event) => setPreferSmallQuickJobs(event.target.checked)} className="mt-0.5 size-4 shrink-0" />
          Prefiere trabajos pequeños y rápidos
        </label>
        <label htmlFor={id("free")} className="flex min-h-10 items-start gap-2 text-sm font-bold text-[var(--ink)]">
          <input id={id("free")} type="checkbox" checked={freePricingNoMinimum} onChange={(event) => setFreePricingNoMinimum(event.target.checked)} className="mt-0.5 size-4 shrink-0" />
          Libertad para fijar precios sin mínimo obligatorio
        </label>
      </div>
      <InlineError message={error} />
      <button type="submit" disabled={saving} className={`${primaryButtonClass} w-full sm:w-auto`}>{saving ? "Guardando…" : "Guardar preferencias"}</button>
    </form>
  );
}

type PanelProps = Pick<AgentsViewProps, "admin" | "showToast">;

const confirmCopy: Partial<Record<AccessAction, { title: string; body: string; submit: string; toast: string }>> = {
  suspend: { title: "Suspender acceso", body: "Dot no podrá entrar en /dot y se cerrarán todas sus sesiones abiertas hasta que vuelvas a activarlo.", submit: "Suspender acceso", toast: "Acceso suspendido" },
  revoke_sessions: { title: "Revocar sesiones", body: "Se cerrarán todas las sesiones abiertas de Dot. Podrá volver a entrar con su frase de acceso.", submit: "Revocar sesiones", toast: "Sesiones revocadas" },
  reset: { title: "Restablecer acceso", body: "Se borrará la frase de acceso de Dot, se cerrarán sus sesiones y se generará una invitación nueva. Tendrá que volver a vincularse.", submit: "Restablecer acceso", toast: "Acceso restablecido" },
  invite: { title: "Generar invitación", body: "Se crea un código de un solo uso que caduca en 24 horas. Cualquier invitación anterior sin usar deja de valer.", submit: "Generar invitación", toast: "Invitación generada" },
};

function AccessPanel({ agent, admin, showToast }: PanelProps & { agent: AccessAgent }) {
  const [confirming, setConfirming] = useState<AccessAction | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const perform = async (action: AccessAction, toast: string) => {
    setBusy(true);
    const result = await admin.run(() => accessAction(action, agent.id));
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setError("");
    if (result.value.invitation) setInvitation(result.value.invitation);
    showToast(action === "revoke_sessions" && result.value.revoked !== undefined ? `${toast}: ${result.value.revoked}` : toast);
    return true;
  };

  return (
    <div id="agents-access">
      <p className="mb-3 text-sm text-[var(--muted-strong)]">Controla quién puede entrar en el espacio /dot. No apaga ni controla el agente de ChatGPT.</p>
      <dl className="mb-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-3 lg:grid-cols-6">
        <Info label="Estado"><Badge tone={accessTone[agent.status]}>{AGENT_STATUS_LABELS[agent.status]}</Badge></Info>
        <Info label="Identificador interno"><span className="break-all font-mono text-xs">{agent.handle}</span></Info>
        <Info label="Vinculación">{agent.hasCredential ? "Frase de acceso creada" : "Sin vincular"}</Info>
        <Info label="Sesiones abiertas">{agent.activeSessions}</Info>
        <Info label="Última actividad">{agent.lastActivityAt ? formatDateTime(agent.lastActivityAt) : "Sin actividad registrada"}</Info>
        <Info label="Último acceso">{agent.lastSeenAt ? formatDateTime(agent.lastSeenAt) : "Nunca"}</Info>
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setConfirming("invite")} disabled={busy} className={smallPrimaryButtonClass}><KeyRound aria-hidden="true" className="size-4" /> Generar invitación</button>
        {agent.status === "suspended" ? (
          <button type="button" onClick={() => void perform("activate", "Acceso activado")} disabled={busy} className={smallButtonClass}><Power aria-hidden="true" className="size-4" /> Activar acceso</button>
        ) : (
          <button type="button" onClick={() => setConfirming("suspend")} disabled={busy} className={smallButtonClass}><Ban aria-hidden="true" className="size-4" /> Suspender acceso</button>
        )}
        <button type="button" onClick={() => setConfirming("revoke_sessions")} disabled={busy} className={smallButtonClass}><LogOut aria-hidden="true" className="size-4" /> Revocar sesiones</button>
        <button type="button" onClick={() => setConfirming("reset")} disabled={busy} className={smallButtonClass}><RotateCcw aria-hidden="true" className="size-4" /> Restablecer acceso</button>
      </div>
      {agent.status === "pending" && <p className="mt-3 text-xs text-[var(--muted-strong)]">Dot quedará activo cuando canjee la invitación en /dot y cree su frase de acceso.</p>}
      <div className="mt-3"><InlineError message={error} /></div>

      {confirming && confirmCopy[confirming] && (
        <ConfirmDialog
          title={confirmCopy[confirming]!.title}
          body={confirmCopy[confirming]!.body}
          submit={confirmCopy[confirming]!.submit}
          busy={busy}
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            const copy = confirmCopy[confirming]!;
            if (await perform(confirming, copy.toast)) setConfirming(null);
          }}
          error={error}
        />
      )}
      {invitation && <InvitationDialog invitation={invitation} agentName={agentLabel(agent)} onClose={() => setInvitation(null)} />}
    </div>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[var(--muted-strong)]">{label}</dt>
      <dd className="mt-0.5 font-bold text-[var(--ink)]">{children}</dd>
    </div>
  );
}

function ConfirmDialog({ title, body, submit, busy, error, onClose, onConfirm }: { title: string; body: string; submit: string; busy: boolean; error: string; onClose: () => void; onConfirm: () => Promise<void> }) {
  return (
    <FinanceDialog title={title} eyebrow="Acceso del agente" onClose={onClose}>
      <div className="space-y-4 px-5 py-5 sm:px-7">
        <p className="text-sm text-[var(--ink)]">{body}</p>
        <p className="text-xs text-[var(--muted-strong)]">{AGENT_ACCESS_NOTE}</p>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="button" onClick={() => void onConfirm()} disabled={busy} className={primaryButtonClass}>{busy ? "Aplicando…" : submit}</button>
        </div>
      </div>
    </FinanceDialog>
  );
}

/** El codigo solo vive en este estado: no se guarda en localStorage ni en la URL y se pierde al cerrar. */
function InvitationDialog({ invitation, agentName, onClose }: { invitation: Invitation; agentName: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invitation.code);
      setCopied(true);
      setCopyError("");
    } catch {
      setCopyError("No se pudo copiar automáticamente. Selecciona el código y cópialo a mano.");
    }
  };

  return (
    <FinanceDialog title="Invitación de acceso" eyebrow={agentName} onClose={onClose}>
      <div className="space-y-4 px-5 py-5 sm:px-7">
        <p role="alert" className="flex items-start gap-2 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-3 text-sm font-bold text-[var(--warning-text)]">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> Este código solo se muestra ahora. No se volverá a mostrar: cópialo antes de cerrar.
        </p>
        <div>
          <p className={labelClass} id="invitation-code-label">Código de invitación</p>
          <code aria-labelledby="invitation-code-label" className="block select-all break-all rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3 font-mono text-sm font-bold text-[var(--ink)]">{invitation.code}</code>
          <p className="mt-1 text-xs text-[var(--muted-strong)]">Caduca el {formatDateTime(invitation.expiresAt)}. Es de un solo uso.</p>
        </div>
        <button type="button" onClick={() => void copy()} className={secondaryButtonClass}>
          {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />} {copied ? "Copiado" : "Copiar código"}
        </button>
        <p role="status" className="sr-only">{copied ? "Código copiado al portapapeles." : ""}</p>
        <InlineError message={copyError} />
        <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--ink)]">
          <li>Entrégale el código a Dot por un canal privado.</li>
          <li>Dot lo escribe en el formulario de /dot (nunca en la URL) y crea su frase de acceso.</li>
          <li>Después entra con su identificador y esa frase.</li>
        </ol>
        <button type="button" onClick={onClose} className={primaryButtonClass}>He copiado el código</button>
      </div>
    </FinanceDialog>
  );
}

function MissionForm({ settings, admin, showToast }: PanelProps & { settings: AgentSettings }) {
  const [goal, setGoal] = useState(centsToInput(settings.goalCents));
  const [threshold, setThreshold] = useState(centsToInput(settings.approvalThresholdCents));
  const [vat, setVat] = useState(bpsToInput(settings.vatRateBps));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const goalCents = parseEurosInput(goal);
        const approvalThresholdCents = parseEurosInput(threshold);
        const vatRate = parsePercentToBps(vat);
        if (goalCents === null) return setError("El objetivo debe ser un importe válido en euros.");
        if (approvalThresholdCents === null) return setError("El límite de aprobación debe ser un importe válido en euros.");
        if (!vatRate.ok) return setError("El IVA debe ser un porcentaje entre 0 y 100, o quedar vacío si no se conoce.");
        setSaving(true);
        const result = await admin.run(() => updateSettings({ agentId: settings.agentId, expectedVersion: settings.version, goalCents, approvalThresholdCents, vatRateBps: vatRate.value }));
        setSaving(false);
        if (result.ok) {
          setError("");
          showToast("Configuración guardada");
        } else {
          setError(result.error);
        }
      }}
    >
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label htmlFor="settings-goal" className={labelClass}>Objetivo económico (€)</label>
          <input id="settings-goal" required inputMode="decimal" value={goal} onChange={(event) => setGoal(event.target.value)} className={inputClass} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">Solo cuentan cobros reales.</p>
        </div>
        <div>
          <label htmlFor="settings-threshold" className={labelClass}>Límite de aprobación (€)</label>
          <input id="settings-threshold" required inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} className={inputClass} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">Desde este total (sumando el mismo trabajo) necesita tu aprobación.</p>
        </div>
        <div>
          <label htmlFor="settings-vat" className={labelClass}>Tipo de IVA (%)</label>
          <input id="settings-vat" inputMode="decimal" value={vat} onChange={(event) => setVat(event.target.value)} placeholder="Sin determinar" className={inputClass} />
          <p className="mt-1 text-xs text-[var(--muted-strong)]">Vacío: no se calculan base ni IVA.</p>
        </div>
      </div>
      <p className="text-xs text-[var(--muted-strong)]">Moneda {settings.currency} · Zona horaria {settings.timezone} · Última modificación {formatDateTime(settings.updatedAt)}</p>
      <InlineError message={error} />
      <button type="submit" disabled={saving} className={`${primaryButtonClass} w-full sm:w-auto`}>{saving ? "Guardando…" : "Guardar cambios"}</button>
    </form>
  );
}

function InstructionsPanel({ agentId, admin, showToast }: PanelProps & { agentId: string }) {
  const instructions = useAgentsResource(admin.enabled, (signal) => listInstructions(agentId, signal), `instructions:${agentId}:${admin.revision}`, admin.handleError);
  const [editing, setEditing] = useState<AgentInstruction | "new" | null>(null);
  const [error, setError] = useState("");

  const toggle = async (instruction: AgentInstruction) => {
    const result = await admin.run(() => updateInstruction({ id: instruction.id, expectedVersion: instruction.version, active: !instruction.active }));
    if (result.ok) {
      setError("");
      showToast(instruction.active ? "Instrucción desactivada" : "Instrucción reactivada");
    } else {
      setError(result.error);
    }
  };

  return (
    <div id="agents-instructions" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-[var(--muted-strong)]">El agente solo ve las activas. No se borran: se desactivan para conservar el historial.</p>
        <button type="button" onClick={() => setEditing("new")} className={`${smallPrimaryButtonClass} shrink-0`}><Plus aria-hidden="true" className="size-4" /> Nueva instrucción</button>
      </div>
      {error && <ErrorState message={error} />}
      <ResourceView
        resource={instructions}
        isEmpty={(list) => list.length === 0}
        empty={<EmptyState icon={ScrollText} title="Sin instrucciones">Añade pautas que Dot debe seguir siempre (tono, servicios que ofrecer, límites…).</EmptyState>}
      >
        {(list) => (
          <ul className="space-y-2">
            {list.map((instruction) => (
              <li key={instruction.id} className={`flex flex-col gap-3 rounded-2xl border border-[var(--line)] p-4 sm:flex-row sm:items-start sm:justify-between ${instruction.active ? "bg-[var(--surface-soft)]" : "bg-[var(--surface)] opacity-75"}`}>
                <div className="min-w-0 space-y-1">
                  <Badge tone={instruction.active ? "success" : "neutral"}>{instruction.active ? "Activa" : "Desactivada"}</Badge>
                  <p className="whitespace-pre-line break-words text-sm text-[var(--ink)]">{instruction.body}</p>
                  <p className="text-xs text-[var(--muted-strong)]">Actualizada {formatDateTime(instruction.updatedAt)}</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => setEditing(instruction)} className={smallButtonClass}>Editar</button>
                  <button type="button" onClick={() => void toggle(instruction)} className={smallButtonClass}>{instruction.active ? "Desactivar" : "Reactivar"}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ResourceView>
      {editing && (
        <InstructionDialog
          initial={editing === "new" ? "" : editing.body}
          onClose={() => setEditing(null)}
          onSubmit={async (body) => {
            const result = await admin.run(() => editing === "new"
              ? createInstruction(agentId, body)
              : updateInstruction({ id: editing.id, expectedVersion: editing.version, body }));
            if (!result.ok) {
              if (result.conflict) setEditing(null);
              setError(result.conflict ? result.error : "");
              return result.conflict ? "" : result.error;
            }
            setEditing(null);
            showToast(editing === "new" ? "Instrucción añadida" : "Instrucción modificada");
            return "";
          }}
        />
      )}
    </div>
  );
}

function InstructionDialog({ initial, onClose, onSubmit }: { initial: string; onClose: () => void; onSubmit: (body: string) => Promise<string> }) {
  const [body, setBody] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <FinanceDialog title={initial ? "Editar instrucción" : "Nueva instrucción"} eyebrow="Instrucciones operativas" onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!body.trim()) return setError("Escribe la instrucción.");
          setSaving(true);
          setError(await onSubmit(body.trim()));
          setSaving(false);
        }}
      >
        <div>
          <label htmlFor="instruction-body" className={labelClass}>Instrucción</label>
          <textarea id="instruction-body" required maxLength={2000} rows={5} value={body} onChange={(event) => setBody(event.target.value)} className={`${inputClass} min-h-32 py-3`} />
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : "Guardar"}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}

function ExpensesPanel({ agentId, admin, showToast }: PanelProps & { agentId: string }) {
  const expenses = useAgentsResource(admin.enabled, (signal) => listExpenses({ agentId }, signal), `expenses:${agentId}:${admin.revision}`, admin.handleError);
  const [adding, setAdding] = useState(false);

  return (
    <div id="agents-expenses" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-[var(--muted-strong)]">Gastos reales de la operación (herramientas, servicios…). Se restan del margen.</p>
        <button type="button" onClick={() => setAdding(true)} className={`${smallPrimaryButtonClass} shrink-0`}><Plus aria-hidden="true" className="size-4" /> Registrar gasto</button>
      </div>
      <ResourceView resource={expenses} isEmpty={(list) => list.length === 0} empty={<EmptyState icon={ReceiptText} title="Sin gastos registrados">Inversión inicial: 0 €.</EmptyState>}>
        {(list) => (
          <ul className="divide-y divide-[var(--line)] text-sm">
            {list.map((expense) => (
              <li key={expense.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0"><span className="font-bold text-[var(--ink)]">{expense.description}</span><span className="block text-xs text-[var(--muted-strong)]">{formatDay(expense.incurredOn)}{expense.orderId ? " · Vinculado a un pedido" : ""}</span></span>
                <span className="font-extrabold tabular-nums text-[var(--ink)]">{formatCents(expense.amountCents)}</span>
              </li>
            ))}
          </ul>
        )}
      </ResourceView>
      {adding && (
        <ExpenseDialog
          onClose={() => setAdding(false)}
          onSubmit={async (input) => {
            const result = await admin.run(() => createExpense({ agentId, ...input }));
            if (!result.ok) return result.error;
            setAdding(false);
            showToast("Gasto registrado");
            return "";
          }}
        />
      )}
    </div>
  );
}

function ExpenseDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (input: { description: string; amountCents: number; incurredOn?: string }) => Promise<string> }) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [incurredOn, setIncurredOn] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <FinanceDialog title="Registrar gasto" eyebrow="Gastos de agentes" onClose={onClose}>
      <form
        className="space-y-4 px-5 py-5 sm:px-7"
        onSubmit={async (event) => {
          event.preventDefault();
          const amountCents = parseEurosInput(amount);
          if (!description.trim()) return setError("Describe el gasto.");
          if (!amountCents || amountCents <= 0) return setError("Indica un importe mayor que cero.");
          setSaving(true);
          setError(await onSubmit({ description: description.trim(), amountCents, incurredOn: incurredOn || undefined }));
          setSaving(false);
        }}
      >
        <div>
          <label htmlFor="expense-description" className={labelClass}>Descripción</label>
          <input id="expense-description" required maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="expense-amount" className={labelClass}>Importe (€)</label>
            <input id="expense-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0,00" className={inputClass} />
          </div>
          <div>
            <label htmlFor="expense-date" className={labelClass}>Fecha</label>
            <input id="expense-date" type="date" value={incurredOn} onChange={(event) => setIncurredOn(event.target.value)} className={inputClass} />
            <p className="mt-1 text-xs text-[var(--muted-strong)]">Vacía: hoy (Madrid).</p>
          </div>
        </div>
        <InlineError message={error} />
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>Cancelar</button>
          <button type="submit" disabled={saving} className={primaryButtonClass}>{saving ? "Guardando…" : "Registrar gasto"}</button>
        </div>
      </form>
    </FinanceDialog>
  );
}

function PermissionList({ title, items, allowed }: { title: string; items: string[]; allowed: boolean }) {
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-[var(--ink)]">{allowed ? <ShieldCheck aria-hidden="true" className="size-4 text-[var(--success-text)]" /> : <Ban aria-hidden="true" className="size-4 text-[var(--danger-text)]" />} {title}</h3>
      <ul className="space-y-1.5 text-sm text-[var(--ink)]">
        {items.map((item) => <li key={item} className="flex items-start gap-2"><span aria-hidden="true" className={`mt-2 size-1.5 shrink-0 rounded-full ${allowed ? "bg-[var(--success-text)]" : "bg-[var(--danger-text)]"}`} />{item}</li>)}
      </ul>
    </div>
  );
}

function IntegrationsPanel({ integrations, admin, showToast }: PanelProps & { integrations: Resource<IntegrationStatus[]> }) {
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState("");

  // The check runs on the server with its own key; the list reloads afterwards through admin.run.
  const verifyStripe = async () => {
    setVerifying(true);
    setVerifyError("");
    const result = await admin.run(() => verifyIntegration("stripe"));
    setVerifying(false);
    if (!result.ok) return setVerifyError(result.error);
    if (result.value.verified) showToast("Conexión con Stripe verificada");
    else setVerifyError(result.value.error ?? "Stripe no ha aceptado la comprobación.");
  };

  return (
    <div id="agents-integrations" className="space-y-3">
      <p className="text-sm text-[var(--muted-strong)]">Estado real de la configuración del servidor. Stripe solo se consulta al pulsar «Verificar conexión».</p>
      <ResourceView resource={integrations} isEmpty={(list) => list.length === 0} empty={<EmptyState icon={Plug} title="Sin integraciones" />}>
        {(list) => (
          <ul className="grid gap-2.5 md:grid-cols-2">
            {list.map((item) => (
              <li key={item.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-soft)] p-4">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-extrabold text-[var(--ink)]">{item.name}</p>
                  <Badge tone={integrationTone[item.status]}>{item.statusLabel}</Badge>
                </div>
                <p className="break-words text-sm text-[var(--muted-strong)]">{item.description}</p>
                {item.id === "stripe" && item.canVerify && (
                  <div className="mt-3 space-y-2">
                    <button type="button" onClick={verifyStripe} disabled={verifying} className={smallButtonClass}>
                      <ShieldCheck aria-hidden="true" className="size-4" /> {verifying ? "Verificando…" : "Verificar conexión"}
                    </button>
                    <InlineError message={verifyError} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </ResourceView>
    </div>
  );
}

