// Ventas de agentes (solo el propietario) y borradores privados de factura de Autonomo.
// Habla con /admin/api/user-vault/*: los borradores viajan ya cifrados, nunca la DEK ni texto plano.
import { withBase } from "@/lib/base-path";
import { ApiError } from "@/lib/user-vault-api";
import type { AutonomoInvoiceDraftRecord, SalesReport } from "@/types/agents";

/** ApiError con el `code` y el cuerpo de la respuesta (p. ej. `draft_exists` trae `draftId`). */
export class AgentsApiError extends ApiError {
  readonly code: string | null;
  readonly body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message, status);
    this.name = "AgentsApiError";
    this.code = typeof body.code === "string" ? body.code : null;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(withBase(`/api/${path}`), {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!response.ok) {
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = await response.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
    } catch {
      // El cuerpo no era JSON: se queda el mensaje generico.
    }
    const message = typeof body.error === "string" ? body.error : "No se pudo completar la operación.";
    throw new AgentsApiError(message, response.status, body);
  }
  return (await response.json()) as T;
}

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export interface SealedDraft {
  id: string;
  sourceKind: AutonomoInvoiceDraftRecord["sourceKind"];
  sourceId: string;
  payload: string;
  payloadIv: string;
}

export const getAgentSales = (signal?: AbortSignal) => request<SalesReport>("user-vault/agents/sales", { signal });

export const listAutonomoDrafts = (signal?: AbortSignal) =>
  request<{ drafts: AutonomoInvoiceDraftRecord[] }>("user-vault/autonomo-drafts", { signal }).then((r) => r.drafts);

/** 201 nuevo, 200 reintento del mismo id. Otra copia de la misma venta lanza 409 `draft_exists` con `draftId`. */
export const createAutonomoDraft = (draft: SealedDraft) =>
  request<{ draft: AutonomoInvoiceDraftRecord }>("user-vault/autonomo-drafts", send("POST", draft)).then((r) => r.draft);

export const deleteAutonomoDraft = (id: string) => request<{ ok: true }>("user-vault/autonomo-drafts", send("DELETE", { id }));
