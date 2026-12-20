import { describe, expect, it } from "vitest";
import { QUOTE_SEND_STATE_LABELS, SENDING_STALE_MS, quoteSendState } from "@/lib/agents/quote-send-state";
import type { QuoteSendRecord, QuoteStatus } from "@/types/agents";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");

const quote = (status: QuoteStatus, extra: Partial<{ revision: number; approvalRequired: boolean; approvalState: "not_required" | "required" | "pending" | "approved" | "changes_requested" | "rejected" }> = {}) => ({
  status, revision: 1, approvalRequired: false, approvalState: "not_required" as const, ...extra,
});

let counter = 0;
const send = (status: QuoteSendRecord["status"], extra: Partial<QuoteSendRecord> = {}): QuoteSendRecord => {
  counter += 1;
  const at = new Date(NOW - 60_000 + counter).toISOString();
  return {
    id: `send-${counter}`, quoteId: "q1", revision: 1, documentId: "doc-1", mode: status === "sent" ? "provider" : "simulated", status,
    recipient: "cliente@example.com", subject: "Presupuesto P-1 · Diseño Creativo", message: "Hola", provider: "simulated",
    providerMessageId: status === "failed" ? "" : "sim_x", error: status === "failed" ? "Fallo" : "", retryable: status === "failed",
    createdAt: at, updatedAt: at, ...extra,
  };
};

const state = (...args: Parameters<typeof quoteSendState>) => quoteSendState(args[0], args[1], args[2] ?? NOW)?.state ?? null;

describe("quote send state labels", () => {
  it("uses the exact Spanish labels", () => {
    expect(QUOTE_SEND_STATE_LABELS).toEqual({
      draft: "Borrador",
      pending_approval: "Pendiente de aprobación",
      ready: "Preparado para enviar",
      simulated: "Envío simulado",
      provider_sent: "Enviado mediante proveedor",
      failed: "Error de envío",
      manual: "Registrado manualmente",
    });
  });
});

describe("quote send state", () => {
  it("a draft under the limit is ready to send; above the limit without approval it stays a draft", () => {
    expect(state(quote("draft"), [])).toBe("ready");
    expect(state(quote("draft", { approvalRequired: true, approvalState: "required" }), [])).toBe("draft");
  });

  it("changes requested is a draft and a pending request is pending approval", () => {
    expect(state(quote("changes_requested"), [])).toBe("draft");
    expect(state(quote("pending_approval", { approvalRequired: true, approvalState: "pending" }), [])).toBe("pending_approval");
  });

  it("an approved quote is ready to send", () => {
    expect(state(quote("approved", { approvalRequired: true, approvalState: "approved" }), [])).toBe("ready");
  });

  it("a sent quote with no send row was recorded manually", () => {
    const view = quoteSendState(quote("sent"), [], NOW);
    expect(view).toMatchObject({ state: "manual", label: "Registrado manualmente", send: null });
    expect(state(quote("accepted"), [])).toBe("manual");
  });

  it("the latest successful send row of the current revision decides simulated or provider", () => {
    expect(state(quote("sent"), [send("simulated")])).toBe("simulated");
    expect(state(quote("sent"), [send("failed"), send("sent")])).toBe("provider_sent");
    expect(state(quote("accepted"), [send("simulated")])).toBe("simulated");
  });

  it("a failed attempt shows the error and is retryable while the quote is not sent", () => {
    const view = quoteSendState(quote("draft"), [send("failed")], NOW);
    expect(view).toMatchObject({ state: "failed", label: "Error de envío", retryable: true });
    expect(view?.send?.status).toBe("failed");
  });

  it("a manual record after a failed attempt wins (the quote is sent, no successful row)", () => {
    expect(state(quote("sent"), [send("failed")])).toBe("manual");
  });

  it("rows of a previous revision do not count", () => {
    expect(state(quote("draft", { revision: 2 }), [send("simulated", { revision: 1 })])).toBe("ready");
    expect(state(quote("sent", { revision: 2 }), [send("simulated", { revision: 1 })])).toBe("manual");
  });

  it("a fresh `sending` row keeps the quote state and flags it in flight; a stale one is a retryable error", () => {
    const fresh = send("sending", { updatedAt: new Date(NOW - 1000).toISOString() });
    expect(quoteSendState(quote("draft"), [fresh], NOW)).toMatchObject({ state: "ready", inFlight: true });
    const stale = send("sending", { updatedAt: new Date(NOW - SENDING_STALE_MS - 1).toISOString() });
    expect(quoteSendState(quote("draft"), [stale], NOW)).toMatchObject({ state: "failed", retryable: true, inFlight: false });
  });

  it("closed quotes without a send row have no send state", () => {
    expect(quoteSendState(quote("cancelled"), [], NOW)).toBeNull();
    expect(quoteSendState(quote("rejected"), [], NOW)).toBeNull();
    expect(state(quote("cancelled"), [send("simulated")])).toBe("simulated");
  });
});
