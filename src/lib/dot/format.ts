// Formato del espacio /dot: importes en centimos enteros (EUR, es-ES) y fechas en Europe/Madrid.
import { AGENT_TIMEZONE } from "@/types/agents";

const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const dateTime = new Intl.DateTimeFormat("es-ES", { timeZone: AGENT_TIMEZONE, dateStyle: "short", timeStyle: "short" });

export const formatCents = (cents: number) => euros.format(cents / 100);

/** Instante ISO (UTC) mostrado en hora de Madrid. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date);
}

/** Fecha de calendario "YYYY-MM-DD" (ya en Madrid): se muestra tal cual, sin convertir de zona. */
export function formatDay(day: string | null | undefined): string {
  const match = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "—";
}

/** "25", "25,50 €", "25.5", "1.234,56" -> centimos. null si no es un importe positivo con hasta dos decimales. */
export function parseEurosToCents(input: string): number | null {
  let text = input.replace(/[\s€]/g, "");
  if (!text) return null;
  if (text.includes(",")) {
    text = text.replace(/\./g, "");
    if (text.split(",").length > 2) return null;
    text = text.replace(",", ".");
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Mensaje para un 429 con la cabecera Retry-After (segundos). */
export function retryAfterMessage(seconds: number | null): string {
  if (!seconds || seconds <= 0) return "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.";
  if (seconds < 60) return `Demasiados intentos. Vuelve a intentarlo dentro de ${seconds} segundos.`;
  const minutes = Math.ceil(seconds / 60);
  return `Demasiados intentos. Vuelve a intentarlo dentro de ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.`;
}

/** Centimos -> texto editable en un campo de euros ("2,50"). */
export const centsToEurosInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Solo enlaces http(s) se muestran como <a>; cualquier otro texto se trata como descripcion. */
export function isHttpLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
