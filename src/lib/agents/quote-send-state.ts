// Pure projection of a quote's sending state, shared by the admin and /dot panels. The quote status and the send
// rows of the current revision decide it; "ready to send" reuses the quote action rule (approval included).
import { checkQuoteAction } from "@/lib/agents/quotes";
import type { Quote, QuoteSendRecord } from "@/types/agents";

export type QuoteSendState = "draft" | "pending_approval" | "ready" | "simulated" | "provider_sent" | "failed" | "manual";

export const QUOTE_SEND_STATE_LABELS: Record<QuoteSendState, string> = {
  draft: "Borrador",
  pending_approval: "Pendiente de aprobación",
  ready: "Preparado para enviar",
  simulated: "Envío simulado",
  provider_sent: "Enviado mediante proveedor",
  failed: "Error de envío",
  manual: "Registrado manualmente",
};

/**
 * A `sending` row older than this is treated as an interrupted attempt (failed, retryable): the server crashed or
 * timed out between recording the attempt and finalizing it. The server applies the same rule before a new attempt.
 */
export const SENDING_STALE_MS = 10 * 60 * 1000;

export interface QuoteSendView {
  state: QuoteSendState;
  label: string;
  /** Latest send row of the current revision that explains the state (null: none, e.g. a manual record). */
  send: QuoteSendRecord | null;
  /** A new attempt (with a new idempotency key) may be made. */
  retryable: boolean;
  /** An attempt is being recorded right now: the UI should not offer another one. */
  inFlight: boolean;
}

type QuoteLike = Pick<Quote, "status" | "revision" | "approvalRequired" | "approvalState">;

export const isStaleSending = (send: Pick<QuoteSendRecord, "status" | "updatedAt">, now = Date.now()) =>
  send.status === "sending" && now - Date.parse(send.updatedAt) > SENDING_STALE_MS;

const view = (state: QuoteSendState, send: QuoteSendRecord | null, extra: Partial<QuoteSendView> = {}): QuoteSendView =>
  ({ state, label: QUOTE_SEND_STATE_LABELS[state], send, retryable: false, inFlight: false, ...extra });

/** Sending state of the quote's current revision; null for a closed quote (rejected/cancelled) that was never e-mailed. */
export function quoteSendState(quote: QuoteLike, sends: QuoteSendRecord[], now = Date.now()): QuoteSendView | null {
  const current = sends
    .filter((send) => send.revision === quote.revision)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const success = current.filter((send) => send.status === "simulated" || send.status === "sent").at(-1) ?? null;
  const latest = current.at(-1) ?? null;
  const successView = (send: QuoteSendRecord) => view(send.status === "sent" ? "provider_sent" : "simulated", send);

  if (quote.status === "sent" || quote.status === "accepted") return success ? successView(success) : view("manual", null);
  if (quote.status === "pending_approval") return view("pending_approval", latest);
  if (latest && (latest.status === "failed" || isStaleSending(latest, now))) return view("failed", latest, { retryable: latest.status === "sending" || latest.retryable });

  const sendable = checkQuoteAction("send", { status: quote.status, required: quote.approvalRequired, approved: quote.approvalState === "approved" }).ok;
  const inFlight = latest?.status === "sending";
  if (sendable) return view("ready", latest, { inFlight });
  if (quote.status === "draft" || quote.status === "changes_requested" || quote.status === "approved") return view("draft", latest, { inFlight });
  return success ? successView(success) : null;
}
