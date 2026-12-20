import type { APIRoute } from "astro";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";
import { formatEuros } from "@/lib/agents/format";
import { databaseFailure, isCents, isUuid, isVersion, nowIso, versionConflict } from "@/lib/server/agents/api";
import { activityStatement } from "@/lib/server/agents/activity";
import { ownerNotFound, requireOwner } from "@/lib/server/agents/owner";
import { rowToSettings } from "@/lib/server/agents/rows";
import type { AgentSettings, CommercialPrefs } from "@/types/agents";

export const prerender = false;

/** Commercial alias: plain text up to 40 characters; '' clears it (the internal display name is shown). */
const isCommercialName = (value: unknown): value is string => typeof value === "string" && value.trim().length <= 40 && !/[<>\u0000-\u001f]/.test(value);

const isVatRate = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10000;

const PREF_TEXTS: Array<[keyof CommercialPrefs & ("launchStrategy" | "pricingGuidelines"), string]> = [
  ["launchStrategy", "La estrategia de lanzamiento"],
  ["pricingGuidelines", "Las pautas de precios"],
];
const PREF_FLAGS: Array<[keyof CommercialPrefs & ("preferSmallQuickJobs" | "freePricingNoMinimum"), string]> = [
  ["preferSmallQuickJobs", "«Priorizar trabajos pequeños y rápidos»"],
  ["freePricingNoMinimum", "«Precio libre sin mínimo»"],
];
/** Control characters other than the line break (\n). */
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;

/**
 * Partial change of the commercial preferences over the current ones: texts trimmed, up to 2000 characters, line
 * breaks allowed but no other control characters; flags strictly boolean; unknown keys rejected.
 */
function mergeCommercialPrefs(current: CommercialPrefs, input: unknown): CommercialPrefs | string {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Las preferencias comerciales deben enviarse como un objeto.";
  const value = input as Record<string, unknown>;
  const known = [...PREF_TEXTS, ...PREF_FLAGS].map(([key]) => key as string);
  if (Object.keys(value).some((key) => !known.includes(key))) return `Preferencia comercial desconocida. Usa: ${known.join(", ")}.`;
  const next = { ...current };
  for (const [key, label] of PREF_TEXTS) {
    const raw = value[key];
    if (raw === undefined) continue;
    const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : null;
    if (text === null || text.length > 2000 || CONTROL.test(text)) return `${label} admite hasta 2000 caracteres de texto.`;
    next[key] = text;
  }
  for (const [key, label] of PREF_FLAGS) {
    const raw = value[key];
    if (raw === undefined) continue;
    if (typeof raw !== "boolean") return `${label} debe ser true o false.`;
    next[key] = raw;
  }
  return next;
}

async function readSettings(agentId: string): Promise<AgentSettings | null> {
  const database = await getTurso();
  const result = await database.execute({ sql: "SELECT * FROM agent_settings WHERE agent_id = ?", args: [agentId] });
  return result.rows[0] ? rowToSettings(result.rows[0]) : null;
}

/** Objetivo, limite de aprobacion, tipo de IVA (opcional) y preferencias comerciales de un agente: `?agentId=`. */
export const GET: APIRoute = async ({ locals, url }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const agentId = url.searchParams.get("agentId");
  if (!isUuid(agentId)) return fail("Indica el agente.", 400);
  try {
    const settings = await readSettings(agentId);
    return settings ? ok({ settings }) : ownerNotFound("El agente");
  } catch (error) {
    return databaseFailure(error);
  }
};

/**
 * Solo el propietario: objetivo economico y limite de aprobacion en centimos enteros; `vatRateBps` (puntos basicos,
 * 2100 = 21 %) o null si es desconocido; `commercialPrefs` (cambio parcial). Control de concurrencia con expectedVersion.
 */
export const PATCH: APIRoute = async ({ locals, request }) => {
  const owner = requireOwner(locals);
  if (!owner.ok) return owner.response;
  const body = await readBody(request);
  if (!body || !isUuid(body.agentId)) return fail("Indica el agente.", 400);
  if (!isVersion(body.expectedVersion)) return fail("Falta expectedVersion (la versión que estás editando).", 400);
  if (body.goalCents !== undefined && !isCents(body.goalCents)) return fail("El objetivo debe expresarse en céntimos enteros (6000 = 60,00 €).", 400);
  if (body.approvalThresholdCents !== undefined && !isCents(body.approvalThresholdCents)) {
    return fail("El límite de aprobación debe expresarse en céntimos enteros (10000 = 100,00 €).", 400);
  }
  if (body.vatRateBps !== undefined && body.vatRateBps !== null && !isVatRate(body.vatRateBps)) {
    return fail("El tipo de IVA va en puntos básicos entre 0 y 10000 (2100 = 21 %), o null si es desconocido.", 400);
  }
  if (body.commercialName !== undefined && !isCommercialName(body.commercialName)) {
    return fail("El nombre comercial admite hasta 40 caracteres de texto.", 400);
  }
  if (
    body.goalCents === undefined && body.approvalThresholdCents === undefined && body.vatRateBps === undefined && body.commercialName === undefined
    && body.commercialPrefs === undefined
  ) {
    return fail("No hay cambios que guardar.", 400);
  }
  try {
    const current = await readSettings(body.agentId);
    if (!current) return ownerNotFound("El agente");
    if (current.version !== body.expectedVersion) return versionConflict();
    const prefs = body.commercialPrefs === undefined ? current.commercialPrefs : mergeCommercialPrefs(current.commercialPrefs, body.commercialPrefs);
    if (typeof prefs === "string") return fail(prefs, 400);
    const next = {
      goalCents: (body.goalCents as number | undefined) ?? current.goalCents,
      approvalThresholdCents: (body.approvalThresholdCents as number | undefined) ?? current.approvalThresholdCents,
      vatRateBps: body.vatRateBps === undefined ? current.vatRateBps : (body.vatRateBps as number | null),
    };
    const agentRow = await (await getTurso()).execute({ sql: "SELECT display_name, commercial_name FROM agents WHERE id = ?", args: [current.agentId] });
    const currentName = String(agentRow.rows[0]?.commercial_name ?? "");
    const nextName = body.commercialName === undefined ? currentName : (body.commercialName as string).trim();
    const changes = [
      nextName !== currentName ? `nombre comercial «${currentName || String(agentRow.rows[0]?.display_name ?? "")}» → «${nextName || String(agentRow.rows[0]?.display_name ?? "")}»` : "",
      next.goalCents !== current.goalCents ? `objetivo ${formatEuros(current.goalCents)} → ${formatEuros(next.goalCents)}` : "",
      next.approvalThresholdCents !== current.approvalThresholdCents
        ? `límite de aprobación ${formatEuros(current.approvalThresholdCents)} → ${formatEuros(next.approvalThresholdCents)}` : "",
      // The texts can be long: the history only records that they changed.
      JSON.stringify(prefs) !== JSON.stringify(current.commercialPrefs) ? "preferencias comerciales actualizadas" : "",
      next.vatRateBps !== current.vatRateBps ? `IVA ${current.vatRateBps === null ? "desconocido" : `${current.vatRateBps / 100} %`} → ${next.vatRateBps === null ? "desconocido" : `${next.vatRateBps / 100} %`}` : "",
    ].filter(Boolean);
    if (!changes.length) return ok({ settings: current });
    const now = nowIso();
    const database = await getTurso();
    const results = await database.batch([
      {
        sql: `UPDATE agent_settings SET goal_cents = ?, approval_threshold_cents = ?, vat_rate_bps = ?, commercial_prefs = ?, updated_at = ?,
            version = version + 1
          WHERE agent_id = ? AND version = ?`,
        args: [next.goalCents, next.approvalThresholdCents, next.vatRateBps, JSON.stringify(prefs), now, current.agentId, current.version],
      },
      { sql: "UPDATE agents SET commercial_name = ?, updated_at = ? WHERE id = ?", args: [nextName, now, current.agentId] },
      activityStatement({
        agentId: current.agentId, actor: "owner", actorId: owner.userId, source: "server", action: "settings.updated",
        entityType: "settings", entityId: current.agentId, result: "Guardada", summary: changes.join(" · "),
      }, { onlyIfChanged: true }).statement,
    ], "write");
    if (results[0].rowsAffected !== 1) return versionConflict();
    return ok({ settings: await readSettings(current.agentId) });
  } catch (error) {
    return databaseFailure(error);
  }
};
