import { useCallback, useEffect, useRef, useState } from "react";
import { AgentsApiError, createAutonomoDraft, deleteAutonomoDraft, getAgentSales, listAutonomoDrafts } from "@/lib/autonomo-drafts-api";
import { decodeDraftBlob, encodeDraftBlob, type DraftBlob } from "@/lib/autonomo/draft-blob";
import type { VaultSession } from "@/hooks/useVaultCredentials";
import type { AutonomoInvoiceDraftRecord, SalesReport } from "@/types/agents";

export interface DecodedDraft extends DraftBlob {
  id: string;
  createdAt: string;
  updatedAt: string;
}

/** 403: no es el propietario de Agentes (o no esta configurado). `userId` solo llega si falta la configuracion. */
export interface SalesAccessDenied {
  message: string;
  userId: string | null;
}

export type SaveDraftResult = { status: "saved"; draft: DecodedDraft } | { status: "exists"; draftId: string };

export interface AgentSalesController {
  report: SalesReport | null;
  /** Borradores descifrados. Lista propia: nunca se mezcla con `autonomo.invoices`. */
  drafts: DecodedDraft[];
  loading: boolean;
  ready: boolean;
  denied: SalesAccessDenied | null;
  error: string;
  load: () => Promise<void>;
  /** `draftId` se fija al abrir el formulario: reintentar el mismo guardado no crea otro borrador. */
  saveDraft: (draftId: string, blob: DraftBlob) => Promise<SaveDraftResult>;
  deleteDraft: (id: string) => Promise<void>;
}

async function decodeAll(records: AutonomoInvoiceDraftRecord[], session: VaultSession) {
  const decoded = await Promise.allSettled(records.map(async (row): Promise<DecodedDraft> => {
    const blob = await decodeDraftBlob({ data: row.payload, iv: row.payloadIv }, session.dek, session.userId, row.id);
    // El origen cifrado tiene que coincidir con la fila: si no, el servidor cambio algo que no debia.
    if (blob.sourceKind !== row.sourceKind || blob.sourceId !== row.sourceId) throw new Error("Origen del borrador alterado");
    return { id: row.id, ...blob, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }));
  const failed = decoded.filter((item) => item.status === "rejected").length;
  return { drafts: decoded.flatMap((item) => (item.status === "fulfilled" ? [item.value] : [])), failed };
}

// Ventas de agentes del propietario + borradores privados. Se carga al abrir la vista, no con Autonomo.
export function useAgentSales(session: VaultSession | null, onSessionError: (reason: unknown) => void): AgentSalesController {
  const [report, setReport] = useState<SalesReport | null>(null);
  const [drafts, setDrafts] = useState<DecodedDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [denied, setDenied] = useState<SalesAccessDenied | null>(null);
  const [error, setError] = useState("");
  const sessionRef = useRef<VaultSession | null>(session);
  useEffect(() => { sessionRef.current = session; }, [session]);
  const userId = session?.userId ?? null;
  const dek = session?.dek ?? null;

  // Otra sesion (cambio de usuario o bloqueo): nada de lo descifrado sobrevive.
  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setReport(null);
      setDrafts([]);
      setDenied(null);
      setError("");
      setReady(false);
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [userId, dek]);

  const requireSession = (): VaultSession => {
    if (!sessionRef.current) throw new Error("Desbloquea tu bóveda antes de guardar.");
    return sessionRef.current;
  };

  const load = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    setLoading(true);
    try {
      const nextReport = await getAgentSales();
      const records = await listAutonomoDrafts();
      const { drafts: decoded, failed } = await decodeAll(records, current);
      // Si mientras tanto se bloqueo o cambio de usuario, lo descifrado no se muestra.
      if (sessionRef.current?.userId !== current.userId || sessionRef.current?.dek !== current.dek) return;
      setReport(nextReport);
      setDrafts(decoded);
      setDenied(null);
      setError(failed ? `No se pudieron descifrar ${failed} ${failed === 1 ? "borrador" : "borradores"}.` : "");
      setReady(true);
    } catch (reason) {
      onSessionError(reason);
      if (reason instanceof AgentsApiError && reason.status === 403) {
        setReport(null);
        setDrafts([]);
        setDenied({ message: reason.message, userId: typeof reason.body.userId === "string" ? reason.body.userId : null });
        setReady(true);
      } else {
        setError(reason instanceof Error ? reason.message : "No se pudieron cargar las ventas de agentes.");
      }
    } finally {
      setLoading(false);
    }
  }, [onSessionError]);

  const saveDraft = useCallback(async (draftId: string, blob: DraftBlob): Promise<SaveDraftResult> => {
    const current = requireSession();
    const sealed = await encodeDraftBlob(blob, current.dek, current.userId, draftId);
    try {
      const record = await createAutonomoDraft({ id: draftId, sourceKind: blob.sourceKind, sourceId: blob.sourceId, payload: sealed.data, payloadIv: sealed.iv });
      const draft: DecodedDraft = { id: record.id, ...blob, createdAt: record.createdAt, updatedAt: record.updatedAt };
      // Un reintento (200) puede devolver lo guardado antes: se relee para mostrar lo que hay de verdad.
      if (record.payload !== sealed.data) await load();
      else setDrafts((list) => [draft, ...list.filter((item) => item.id !== draft.id)]);
      setReport((previous) => previous && markDrafted(previous, blob.sourceId, record.id));
      return { status: "saved", draft };
    } catch (reason) {
      onSessionError(reason);
      if (reason instanceof AgentsApiError && reason.code === "draft_exists" && typeof reason.body.draftId === "string") {
        // Ya importado: se muestra el existente, nunca se crea un segundo.
        await load();
        return { status: "exists", draftId: reason.body.draftId };
      }
      throw reason;
    }
  }, [load, onSessionError]);

  const deleteDraft = useCallback(async (id: string) => {
    try {
      await deleteAutonomoDraft(id);
    } catch (reason) {
      onSessionError(reason);
      throw reason;
    }
    setDrafts((list) => list.filter((item) => item.id !== id));
    // El estado de facturacion lo calcula el servidor: se recarga.
    await load();
  }, [load, onSessionError]);

  return { report, drafts, loading, ready, denied, error, load, saveDraft, deleteDraft };
}

function markDrafted(report: SalesReport, orderId: string, draftId: string): SalesReport {
  const mark = (block: SalesReport["real"]) => ({
    ...block,
    sales: block.sales.map((sale) => (sale.orderId === orderId ? { ...sale, billingStatus: "draft_prepared" as const, draftId } : sale)),
  });
  return { ...report, real: mark(report.real), simulated: { ...mark(report.simulated), label: report.simulated.label } };
}
