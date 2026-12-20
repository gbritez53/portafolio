// Printable content of a quote: only what the client may read, frozen per revision. Fictitious data only.
import { describe, expect, it } from "vitest";
import { buildQuoteDocument, businessFromSite, type QuoteBusiness } from "@/lib/agents/quote-document";

const business: QuoteBusiness = { name: "Diseño Creativo", email: "hola@example.com", phone: "+34 600 000 000", website: "example.com" };

/** A full quote as the server holds it, internal fields included: the builder must pick only printable ones. */
const storedQuote = {
  id: "11111111-1111-4111-8111-111111111111",
  agentId: "22222222-2222-4222-8222-222222222222",
  opportunityId: "33333333-3333-4333-8333-333333333333",
  number: "PRE-2026-ABCDEF",
  clientName: "Nova Market",
  items: [
    { description: "Diseño de la página de inicio", quantity: 1, unitCents: 6000 },
    { description: "Fichas de producto", quantity: 3, unitCents: 1250 },
  ],
  subtotalCents: 9750,
  discountCents: 750,
  totalCents: 9000,
  scope: "Página de inicio y tres fichas de producto.",
  deliveryDays: 5,
  revisionsIncluded: 2,
  status: "sent",
  revision: 3,
  clientResponse: "RESPUESTA-INTERNA-DEL-CLIENTE",
  acceptanceEvidence: "EVIDENCIA-INTERNA",
  acceptanceEvidenceUrl: "https://example.com/evidencia-interna",
  contentHash: "HASH-INTERNO",
};

const build = (issuedAt = "2026-12-20T10:00:00.000Z") => buildQuoteDocument({ quote: storedQuote, business, preparedBy: "Vera", issuedAt });

describe("buildQuoteDocument", () => {
  it("prints number, revision, Madrid date in Spanish, business, client, lines with totals and the stored amounts", () => {
    const content = build();
    expect(content).toMatchObject({
      number: "PRE-2026-ABCDEF",
      revision: 3,
      issuedAt: "2026-12-20T10:00:00.000Z",
      issuedLabel: "20 de diciembre de 2026",
      business,
      preparedBy: "Vera",
      client: "Nova Market",
      subtotalCents: 9750,
      discountCents: 750,
      totalCents: 9000,
      scope: "Página de inicio y tres fichas de producto.",
      deliveryDays: 5,
      revisionsIncluded: 2,
    });
    expect(content.lines).toEqual([
      { description: "Diseño de la página de inicio", quantity: 1, unitCents: 6000, totalCents: 6000 },
      { description: "Fichas de producto", quantity: 3, unitCents: 1250, totalCents: 3750 },
    ]);
  });

  it("dates the document in Europe/Madrid, not UTC", () => {
    expect(build("2026-12-31T23:30:00.000Z").issuedLabel).toBe("1 de enero de 2027");
  });

  it("excludes every internal field: ids, status, evidence, client response and hashes", () => {
    const json = JSON.stringify(build());
    for (const secret of [storedQuote.id, storedQuote.agentId, storedQuote.opportunityId, "RESPUESTA-INTERNA", "EVIDENCIA-INTERNA", "evidencia-interna", "HASH-INTERNO"]) {
      expect(json).not.toContain(secret);
    }
    expect(Object.keys(build()).sort()).toEqual([
      "business", "client", "conditions", "deliveryDays", "discountCents", "issuedAt", "issuedLabel", "lines", "number", "preparedBy",
      "revision", "revisionsIncluded", "scope", "subtotalCents", "totalCents",
    ]);
  });

  it("adds fixed acceptance conditions that invent no validity period, taxes or fiscal data", () => {
    const conditions = build().conditions.join(" ");
    expect(conditions).toContain("revisión 3");
    expect(conditions).toMatch(/enlace de pago/);
    expect(conditions).not.toMatch(/validez|IVA|NIF|CIF/i);
  });
});

describe("businessFromSite", () => {
  it("takes name, contact e-mail, WhatsApp and the site without protocol; nothing fiscal", () => {
    expect(businessFromSite({ name: "Diseño Creativo", email: "a@b.es", whatsappDisplay: "+34 625 959 676", url: "https://www.example.com/" }))
      .toEqual({ name: "Diseño Creativo", email: "a@b.es", phone: "+34 625 959 676", website: "www.example.com" });
  });

  it("leaves the website empty when the site URL is not configured", () => {
    expect(businessFromSite({ name: "Diseño Creativo", email: "a@b.es", whatsappDisplay: "+34", url: "" }).website).toBe("");
  });
});
