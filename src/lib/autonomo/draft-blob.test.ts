import { describe, expect, it } from "vitest";
import { AUTONOMO_DRAFT_BLOB_VERSION, decodeDraftBlob, encodeDraftBlob, type DraftBlob } from "@/lib/autonomo/draft-blob";
import { aad, encryptJson, generateDek, importDek, VaultCryptoError } from "@/lib/vault/crypto";

const ORDER_ID = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";

const blob: DraftBlob = {
  sourceKind: "agent_order",
  sourceId: ORDER_ID,
  orderCode: "PED-0001",
  agentName: "Dot",
  counterparty: "Clara Ficticia",
  counterpartyType: "individual",
  concept: "Catálogo PDF de 80 productos a Excel",
  date: "2026-12-17",
  base: 2066,
  vatRate: 21,
  note: "Revisar antes de emitir",
  simulated: false,
};

describe("blob de borradores de factura (Autónomo)", () => {
  it("usa su propio AAD por usuario y borrador", () => {
    expect(aad.autonomoDraft("u1", "d1")).toBe("aut-draft:v1:u1:d1");
  });

  it("cifra y descifra un borrador sin dejar texto plano", async () => {
    const dek = await importDek(generateDek());
    const sealed = await encodeDraftBlob(blob, dek, "u1", "d1");
    expect(sealed.data).not.toContain("Clara");
    expect(await decodeDraftBlob(sealed, dek, "u1", "d1")).toEqual(blob);
  });

  it("rechaza un AAD distinto: otra fila, otro usuario o el de una factura", async () => {
    const dek = await importDek(generateDek());
    const sealed = await encodeDraftBlob(blob, dek, "u1", "d1");
    await expect(decodeDraftBlob(sealed, dek, "u1", "d2")).rejects.toBeInstanceOf(VaultCryptoError);
    await expect(decodeDraftBlob(sealed, dek, "u2", "d1")).rejects.toBeInstanceOf(VaultCryptoError);
    const asInvoice = await encryptJson({ ...blob, v: AUTONOMO_DRAFT_BLOB_VERSION, type: "aut-draft" }, dek, aad.autonomoInvoice("u1", "d1"));
    await expect(decodeDraftBlob(asInvoice, dek, "u1", "d1")).rejects.toBeInstanceOf(VaultCryptoError);
  });

  it("rechaza una versión desconocida", async () => {
    const dek = await importDek(generateDek());
    const sealed = await encryptJson({ ...blob, v: 2, type: "aut-draft" }, dek, aad.autonomoDraft("u1", "d1"));
    await expect(decodeDraftBlob(sealed, dek, "u1", "d1")).rejects.toMatchObject({ code: "UNSUPPORTED_VERSION" });
  });

  it("rechaza un borrador con forma inválida", async () => {
    const dek = await importDek(generateDek());
    const bad: Record<string, unknown>[] = [
      { ...blob, type: "aut-inv" },
      { ...blob, sourceKind: "manual" },
      { ...blob, sourceId: "" },
      { ...blob, date: "17/12/2026" },
      { ...blob, base: -1 },
      { ...blob, base: 20.5 },
      { ...blob, vatRate: 7 },
      { ...blob, counterpartyType: "robot" },
      { ...blob, concept: 42 },
      { ...blob, simulated: "no" },
    ];
    for (const [index, shape] of bad.entries()) {
      const sealed = await encryptJson({ v: AUTONOMO_DRAFT_BLOB_VERSION, type: "aut-draft", ...shape }, dek, aad.autonomoDraft("u1", `d${index}`));
      await expect(decodeDraftBlob(sealed, dek, "u1", `d${index}`)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
  });

  it("rellena los textos opcionales que falten", async () => {
    const dek = await importDek(generateDek());
    const { note: _note, orderCode: _code, agentName: _agent, ...rest } = blob;
    const sealed = await encryptJson({ ...rest, v: AUTONOMO_DRAFT_BLOB_VERSION, type: "aut-draft" }, dek, aad.autonomoDraft("u1", "d1"));
    expect(await decodeDraftBlob(sealed, dek, "u1", "d1")).toEqual({ ...blob, note: "", orderCode: "", agentName: "" });
  });
});
