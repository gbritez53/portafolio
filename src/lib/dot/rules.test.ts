import { describe, expect, it } from "vitest";
import {
  activityActorLabel, activitySourceLabel, approvalPreview, availableQuoteActions, deliveryBlock, itemToDraft, parseItemDrafts, parseWholeNumber, previewTotals, sendBlock,
} from "@/lib/dot/rules";
import type { QuoteStatus } from "@/types/agents";

describe("parseItemDrafts + previewTotals", () => {
  it("computes a local preview from the line items and the discount", () => {
    const parsed = parseItemDrafts([
      { description: "Conversión PDF a Excel", quantity: "1", unitPrice: "20" },
      { description: "Revisión", quantity: "2", unitPrice: "2,50" },
    ]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.items).toEqual([
      { description: "Conversión PDF a Excel", quantity: 1, unitCents: 2000 },
      { description: "Revisión", quantity: 2, unitCents: 250 },
    ]);
    expect(previewTotals(parsed.items, 0)).toEqual({ subtotalCents: 2500, totalCents: 2500, discountTooHigh: false });
    expect(previewTotals(parsed.items, 500)).toEqual({ subtotalCents: 2500, totalCents: 2000, discountTooHigh: false });
    expect(previewTotals(parsed.items, 2600).discountTooHigh).toBe(true);
  });

  it("reports invalid rows by position and ignores fully empty rows", () => {
    const parsed = parseItemDrafts([
      { description: "", quantity: "", unitPrice: "" },
      { description: "Diseño", quantity: "0", unitPrice: "10" },
      { description: "", quantity: "1", unitPrice: "x" },
    ]);
    expect(parsed.items).toEqual([]);
    expect(parsed.errors).toEqual([
      "Línea 2: la cantidad debe ser un número entero entre 1 y 10000.",
      "Línea 3: escribe la descripción.",
      "Línea 3: el precio unitario no es un importe válido.",
    ]);
  });
});

describe("approvalPreview (cumulative per opportunity)", () => {
  const quotes = [
    { id: "a", opportunityId: "op1", totalCents: 6000, status: "sent" as QuoteStatus },
    { id: "b", opportunityId: "op1", totalCents: 9000, status: "cancelled" as QuoteStatus },
    { id: "c", opportunityId: "op2", totalCents: 9000, status: "draft" as QuoteStatus },
  ];

  it("stays below the limit when the live quotes of the same job add up to less", () => {
    expect(approvalPreview({ quoteId: "new", opportunityId: "op1", totalCents: 2500, quotes, thresholdCents: 10000 }))
      .toEqual({ cumulativeCents: 8500, required: false });
  });

  it("requires approval at the limit, counting live siblings only", () => {
    expect(approvalPreview({ quoteId: "new", opportunityId: "op1", totalCents: 4000, quotes, thresholdCents: 10000 }))
      .toEqual({ cumulativeCents: 10000, required: true });
  });

  it("does not count the edited quote twice", () => {
    expect(approvalPreview({ quoteId: "a", opportunityId: "op1", totalCents: 7000, quotes, thresholdCents: 10000 }))
      .toEqual({ cumulativeCents: 7000, required: false });
  });

  it("adds the quotes of the root order when the opportunity is an extension", () => {
    const links = [{ id: "op1", parentOpportunityId: null }, { id: "op3", parentOpportunityId: "op1" }];
    expect(approvalPreview({ quoteId: "new", opportunityId: "op3", totalCents: 4000, quotes, thresholdCents: 10000, opportunities: links }))
      .toEqual({ cumulativeCents: 10000, required: true });
    // Without links every opportunity is its own order (previous behavior).
    expect(approvalPreview({ quoteId: "new", opportunityId: "op3", totalCents: 4000, quotes, thresholdCents: 10000 }))
      .toEqual({ cumulativeCents: 4000, required: false });
  });
});

describe("sendBlock", () => {
  it("does not block when no approval is needed or the current revision is approved", () => {
    expect(sendBlock({ approvalRequired: false, approvalState: "not_required" }).blocked).toBe(false);
    expect(sendBlock({ approvalRequired: true, approvalState: "approved" }).blocked).toBe(false);
  });

  it("blocks with a reason for every other approval state", () => {
    expect(sendBlock({ approvalRequired: true, approvalState: "required" })).toEqual({
      blocked: true,
      reason: "Alcanza el límite de aprobación: solicita la aprobación de Gabriel. No podrás registrar el envío ni la aceptación hasta que la apruebe.",
    });
    expect(sendBlock({ approvalRequired: true, approvalState: "pending" }).reason).toContain("Esperando la aprobación de Gabriel");
    expect(sendBlock({ approvalRequired: true, approvalState: "changes_requested" }).reason).toContain("Gabriel pidió cambios");
    expect(sendBlock({ approvalRequired: true, approvalState: "rejected" }).reason).toContain("Gabriel rechazó");
  });
});

describe("availableQuoteActions", () => {
  it("follows the server transitions", () => {
    expect(availableQuoteActions("draft")).toEqual(["edit", "request_approval", "send", "cancel"]);
    expect(availableQuoteActions("pending_approval")).toEqual(["edit", "cancel"]);
    expect(availableQuoteActions("approved")).toEqual(["edit", "send", "cancel"]);
    expect(availableQuoteActions("changes_requested")).toEqual(["edit", "request_approval", "cancel"]);
    expect(availableQuoteActions("sent")).toEqual(["edit", "request_approval", "client_response", "accept", "cancel"]);
    expect(availableQuoteActions("accepted")).toEqual([]);
    expect(availableQuoteActions("rejected")).toEqual([]);
    expect(availableQuoteActions("cancelled")).toEqual([]);
  });
});

describe("deliveryBlock", () => {
  it("blocks delivery until the server confirms the payment", () => {
    expect(deliveryBlock({ paymentStatus: "unpaid", workStatus: "ready" })).toEqual({
      blocked: true,
      reason: "Entrega bloqueada: el servidor todavía no ha confirmado el cobro. Solo Gabriel o el servidor pueden confirmarlo.",
    });
    expect(deliveryBlock({ paymentStatus: "refunded", workStatus: "ready" }).blocked).toBe(true);
    expect(deliveryBlock({ paymentStatus: "paid", workStatus: "ready" })).toEqual({ blocked: false, reason: "" });
  });

  it("blocks closed orders", () => {
    expect(deliveryBlock({ paymentStatus: "paid", workStatus: "delivered" }).reason).toBe("El pedido ya está entregado.");
    expect(deliveryBlock({ paymentStatus: "paid", workStatus: "cancelled" }).reason).toBe("El pedido está cancelado.");
  });
});

describe("activity labels", () => {
  it("distinguishes what Dot registered from what the server verified", () => {
    expect(activitySourceLabel("agent", "Dot")).toBe("Registrado por Dot");
    expect(activitySourceLabel("server", "Dot")).toBe("Verificado por el servidor");
    expect(activityActorLabel("agent", "Dot")).toBe("Dot");
    expect(activityActorLabel("owner", "Dot")).toBe("Gabriel");
    expect(activityActorLabel("system", "Dot")).toBe("Sistema");
  });
});

describe("itemToDraft", () => {
  it("turns server cents back into editable euro text", () => {
    expect(itemToDraft({ description: "Excel", quantity: 2, unitCents: 1250 })).toEqual({ description: "Excel", quantity: "2", unitPrice: "12,50" });
    expect(parseItemDrafts([itemToDraft({ description: "Excel", quantity: 2, unitCents: 1250 })]).items).toEqual([{ description: "Excel", quantity: 2, unitCents: 1250 }]);
  });
});

describe("parseWholeNumber", () => {
  it("rejects empty or blank fields instead of reading them as 0", () => {
    expect(parseWholeNumber("", 0, 365)).toBeNull();
    expect(parseWholeNumber("   ", 0, 100)).toBeNull();
  });

  it("accepts whole numbers inside the range, including 0 when typed", () => {
    expect(parseWholeNumber("0", 0, 100)).toBe(0);
    expect(parseWholeNumber(" 7 ", 0, 365)).toBe(7);
  });

  it("rejects decimals, negatives and values out of range", () => {
    expect(parseWholeNumber("3.5", 0, 365)).toBeNull();
    expect(parseWholeNumber("-1", 0, 365)).toBeNull();
    expect(parseWholeNumber("366", 0, 365)).toBeNull();
  });
});
