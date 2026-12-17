// Formato de la seccion Agentes: euros (centimos enteros), fechas en Europe/Madrid y entradas de formulario.
import { formatEuros } from "@/lib/agents/format";
import { AGENT_TIMEZONE } from "@/types/agents";

/** Importe en euros; un importe desconocido se muestra como "—" (no se inventa). */
export const formatCents = (cents: number | null | undefined) => (cents === null || cents === undefined ? "—" : formatEuros(cents));

const dateTime = new Intl.DateTimeFormat("es-ES", {
  timeZone: AGENT_TIMEZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const timeOnly = new Intl.DateTimeFormat("es-ES", { timeZone: AGENT_TIMEZONE, hour: "2-digit", minute: "2-digit" });
// Los campos de solo fecha ya son dias de Madrid: se formatean en UTC para no moverlos de dia.
const dayOnly = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const longDay = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: AGENT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const percentFormat = new Intl.NumberFormat("es-ES", { style: "percent", maximumFractionDigits: 1 });

const toDate = (iso: string | null | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const fromDayKey = (key: string | null | undefined) => {
  const match = key ? DAY_KEY.exec(key) : null;
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
};

export function formatDateTime(iso: string | null | undefined): string {
  const date = toDate(iso);
  return date ? dateTime.format(date) : "—";
}

export function formatTime(iso: string | null | undefined): string {
  const date = toDate(iso);
  return date ? timeOnly.format(date) : "—";
}

/** "YYYY-MM-DD" -> "17 dic 2026". */
export function formatDay(key: string | null | undefined): string {
  const date = fromDayKey(key);
  return date ? dayOnly.format(date) : "—";
}

export function formatLongDay(key: string): string {
  const date = fromDayKey(key);
  return date ? longDay.format(date) : key;
}

/** Dia de calendario de Madrid ("YYYY-MM-DD") de un instante ISO. */
export function madridDayKey(iso: string): string {
  const date = toDate(iso);
  return date ? dayKeyFormat.format(date) : "";
}

/** Tasa 0..1 -> "40 %"; sin datos todavia -> "—". */
export const formatRate = (rate: number | null | undefined) => (rate === null || rate === undefined ? "—" : percentFormat.format(rate));

/** "25", "25,5", "1.234,56", "19.99" -> centimos. null si no es un importe valido (>= 0, maximo 2 decimales). */
export function parseEurosInput(text: string): number | null {
  let value = text.replace(/[€\s]/g, "");
  if (!value) return null;
  if (value.includes(",")) {
    value = value.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+\.\d{3}(\.\d{3})*$/.test(value)) {
    value = value.replace(/\./g, "");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [units, decimals = ""] = value.split(".");
  return Number(units) * 100 + Number(decimals.padEnd(2, "0"));
}

/** Centimos -> texto editable ("60,00"). */
export const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Porcentaje -> puntos basicos. Vacio = tipo desconocido (null). */
export function parsePercentToBps(text: string): { ok: true; value: number | null } | { ok: false } {
  const value = text.replace(/[%\s]/g, "").replace(",", ".");
  if (!value) return { ok: true, value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return { ok: false };
  const bps = Math.round(Number(value) * 100);
  return bps > 10000 ? { ok: false } : { ok: true, value: bps };
}

export const bpsToInput = (bps: number | null) => (bps === null ? "" : String(bps / 100).replace(".", ","));

/** Enlaces escritos por el agente: solo http/https se convierten en enlace; cualquier otra cosa es texto. */
export function safeExternalUrl(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Limite de aprobacion que se muestra en la bandeja: el configurado, nunca un 100 € fijo. */
export function approvalThresholdLabel(agents: Array<{ settings: { approvalThresholdCents: number } }>): string {
  const limits = [...new Set(agents.map((agent) => agent.settings.approvalThresholdCents))];
  if (limits.length === 0) return "el límite configurado";
  return limits.length === 1 ? formatCents(limits[0]) : "el límite de cada agente";
}
