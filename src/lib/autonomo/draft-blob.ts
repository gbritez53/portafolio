// Borrador privado de factura preparado desde una venta de agentes. Se cifra con la DEK en el navegador.
// No es una factura emitida: vive en su propia tabla y nunca entra en `autonomo.invoices` ni en los impuestos.
import { aad, decryptJson, encryptJson, VaultCryptoError, type Sealed } from "@/lib/vault/crypto";
import { VAT_RATES, type CounterpartyType, type VatRate } from "@/types/autonomo";
import type { AutonomoDraftSourceKind } from "@/types/agents";

export const AUTONOMO_DRAFT_BLOB_VERSION = 1;
/** Marca del contenido: un blob de factura u otro tipo nunca pasa por borrador (ni al reves). */
const DRAFT_TYPE = "aut-draft";

export interface DraftBlob {
  sourceKind: AutonomoDraftSourceKind;
  /** Pedido de origen (id). */
  sourceId: string;
  orderCode: string;
  agentName: string;
  /** Cliente. */
  counterparty: string;
  counterpartyType: CounterpartyType;
  concept: string;
  /** YYYY-MM-DD previsto para la factura. */
  date: string;
  /** Base imponible en centimos. */
  base: number;
  vatRate: VatRate;
  note: string;
  /** Venta cubierta solo por cobros de prueba (Stripe Sandbox o simulación interna). */
  simulated: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COUNTERPARTY_TYPES = new Set(["company", "freelancer", "individual", "foreign"]);
const SOURCE_KINDS = new Set(["agent_order"]);

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function encodeDraftBlob(blob: DraftBlob, dek: CryptoKey, userId: string, draftId: string): Promise<Sealed> {
  return encryptJson({ ...blob, v: AUTONOMO_DRAFT_BLOB_VERSION, type: DRAFT_TYPE }, dek, aad.autonomoDraft(userId, draftId));
}

export async function decodeDraftBlob(sealed: Sealed, dek: CryptoKey, userId: string, draftId: string): Promise<DraftBlob> {
  const raw = await decryptJson<unknown>(sealed, dek, aad.autonomoDraft(userId, draftId));
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new VaultCryptoError("INVALID_INPUT", "Borrador invalido");
  const value = raw as Record<string, unknown>;
  if (value.v !== AUTONOMO_DRAFT_BLOB_VERSION) {
    throw new VaultCryptoError("UNSUPPORTED_VERSION", `Version de borrador no soportada: ${String(value.v)}`);
  }
  const { type, sourceKind, sourceId, counterparty, counterpartyType, concept, date, base, vatRate, simulated } = value;
  const valid = type === DRAFT_TYPE
    && typeof sourceKind === "string" && SOURCE_KINDS.has(sourceKind)
    && typeof sourceId === "string" && sourceId.length > 0
    && typeof counterparty === "string"
    && typeof counterpartyType === "string" && COUNTERPARTY_TYPES.has(counterpartyType)
    && typeof concept === "string"
    && typeof date === "string" && DATE.test(date)
    && Number.isInteger(base) && (base as number) >= 0
    && VAT_RATES.includes(vatRate as VatRate)
    && typeof simulated === "boolean";
  if (!valid) throw new VaultCryptoError("INVALID_INPUT", "Borrador invalido");
  return {
    sourceKind: sourceKind as AutonomoDraftSourceKind,
    sourceId,
    orderCode: text(value.orderCode),
    agentName: text(value.agentName),
    counterparty,
    counterpartyType: counterpartyType as CounterpartyType,
    concept,
    date,
    base: base as number,
    vatRate: vatRate as VatRate,
    note: text(value.note),
    simulated,
  };
}
