import { describe, expect, it } from "vitest";
import { decodeInvoiceBlob } from "@/lib/autonomo/blob";
import { decodeDraftBlob, encodeDraftBlob, type DraftBlob } from "@/lib/autonomo/draft-blob";
import { quarterly130, quarterlyVat } from "@/lib/autonomo/taxes";
import { generateDek, importDek, VaultCryptoError } from "@/lib/vault/crypto";
import type { Invoice } from "@/types/autonomo";

// Los borradores de ventas de agentes viven aparte: nunca entran en `autonomo.invoices` ni en los impuestos.

const invoice = (id: string, patch: Partial<Invoice>): Invoice => ({
  id,
  kind: "issued",
  number: "",
  date: "2026-02-01",
  counterparty: "Cliente",
  counterpartyType: "company",
  base: 100_000,
  vatRate: 21,
  withholdingRate: 0,
  deductible: true,
  note: "",
  createdAt: "",
  updatedAt: "",
  ...patch,
});

const invoices: Invoice[] = [
  invoice("i1", { date: "2025-06-01", base: 2_000_000 }),
  invoice("i2", { date: "2026-02-01", base: 100_000 }),
  invoice("i3", { date: "2026-05-10", kind: "received", base: 20_000 }),
  invoice("i4", { date: "2026-11-20", base: 300_000, withholdingRate: 15 }),
];

const draft = (patch: Partial<DraftBlob>): DraftBlob => ({
  sourceKind: "agent_order",
  sourceId: "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
  orderCode: "PED-0001",
  agentName: "Dot",
  counterparty: "Clara Ficticia",
  counterpartyType: "individual",
  concept: "Catálogo a Excel",
  date: "2026-12-17",
  base: 2066,
  vatRate: 21,
  note: "",
  simulated: false,
  ...patch,
});

describe("borradores de Autónomo y cálculos fiscales", () => {
  it("guardar borradores no cambia el 303 ni el 130", async () => {
    const vatBefore = quarterlyVat(invoices, 2026);
    const irpfBefore = quarterly130(invoices, 2026, "2025-01-01");

    // Borradores en todos los trimestres del año, cifrados y descifrados como hace la vista.
    const dek = await importDek(generateDek());
    const drafts = await Promise.all(["2026-01-15", "2026-04-15", "2026-08-15", "2026-12-17"].map(async (date, index) => {
      const sealed = await encodeDraftBlob(draft({ date, base: 50_000 * (index + 1) }), dek, "u1", `d${index}`);
      return decodeDraftBlob(sealed, dek, "u1", `d${index}`);
    }));
    expect(drafts).toHaveLength(4);

    expect(quarterlyVat(invoices, 2026)).toEqual(vatBefore);
    expect(quarterly130(invoices, 2026, "2025-01-01")).toEqual(irpfBefore);
    expect(vatBefore.map((quarter) => quarter.accrued)).toEqual([21_000, 0, 0, 63_000]);
  });

  it("un borrador nunca se descifra como factura, ni siquiera con el AAD de factura", async () => {
    const dek = await importDek(generateDek());
    const sealed = await encodeDraftBlob(draft({}), dek, "u1", "d1");
    await expect(decodeInvoiceBlob(sealed, dek, "u1", "d1")).rejects.toBeInstanceOf(VaultCryptoError);
  });

  it("el tipo de borrador no se acepta como factura en los cálculos", () => {
    const drafts = [draft({})];
    // @ts-expect-error un borrador no es una Invoice: no puede llegar a quarterlyVat.
    expect(() => quarterlyVat(drafts, 2026)).not.toThrow();
    // @ts-expect-error tampoco al modelo 130.
    expect(() => quarterly130(drafts, 2026)).not.toThrow();
  });
});
