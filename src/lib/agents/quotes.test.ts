import { describe, expect, it } from "vitest";
import {
  approvalState,
  checkOwnerDecision,
  checkQuoteAction,
  cumulativeLiveTotalCents,
  hasValidApproval,
  quoteFingerprint,
  quoteTotals,
  requiresApproval,
  reviseQuote,
  validateQuoteContent,
} from "@/lib/agents/quotes";
import type { QuoteContent } from "@/types/agents";

const content = (unitCents: number, extra: Partial<QuoteContent> = {}): QuoteContent => ({
  items: [{ description: "Conversión de catálogo", quantity: 1, unitCents }],
  discountCents: 0,
  scope: "Catálogo PDF de 80 productos a Excel",
  deliveryDays: 3,
  revisionsIncluded: 1,
  ...extra,
});

describe("quote totals", () => {
  it("adds line items in integer cents and subtracts the discount", () => {
    const totals = quoteTotals({
      items: [
        { description: "A", quantity: 3, unitCents: 333 },
        { description: "B", quantity: 1, unitCents: 1 },
      ],
      discountCents: 100,
    });
    expect(totals).toEqual({ subtotalCents: 1000, totalCents: 900 });
  });

  it("validates the content and rejects non-integer cents, empty items or a discount above the subtotal", () => {
    expect(validateQuoteContent(content(2500))).toEqual({ ok: true, content: content(2500) });
    expect(validateQuoteContent(content(25.5)).ok).toBe(false);
    expect(validateQuoteContent({ ...content(2500), items: [] }).ok).toBe(false);
    expect(validateQuoteContent(content(2500, { discountCents: 2501 })).ok).toBe(false);
    expect(validateQuoteContent(content(2500, { deliveryDays: -1 })).ok).toBe(false);
    expect(validateQuoteContent({ ...content(2500), items: [{ description: "", quantity: 1, unitCents: 1 }] }).ok).toBe(false);
    expect(validateQuoteContent(null).ok).toBe(false);
  });

  it("drops unknown fields so a client-sent total is never trusted", () => {
    const result = validateQuoteContent({ ...content(2500), totalCents: 1, subtotalCents: 1 });
    expect(result).toEqual({ ok: true, content: content(2500) });
  });
});

describe("approval threshold (default 100 €)", () => {
  const sibling = (id: string, totalCents: number, status: "draft" | "sent" | "accepted" | "rejected" | "cancelled" = "accepted") => ({ id, totalCents, status });

  it("99,99 € is allowed without approval", () => {
    expect(requiresApproval({ id: "q", totalCents: 9999 }, [])).toBe(false);
  });

  it("100 € is blocked until approval", () => {
    expect(requiresApproval({ id: "q", totalCents: 10000 }, [])).toBe(true);
  });

  it("150 € needs approval", () => {
    expect(requiresApproval({ id: "q", totalCents: 15000 }, [])).toBe(true);
  });

  it("an extension of the same job crossing the threshold needs approval (cumulative live quotes)", () => {
    expect(cumulativeLiveTotalCents({ id: "q2", totalCents: 5000 }, [sibling("q1", 6000)])).toBe(11000);
    expect(requiresApproval({ id: "q2", totalCents: 5000 }, [sibling("q1", 6000)])).toBe(true);
  });

  it("rejected and cancelled quotes do not count, and the candidate is not counted twice", () => {
    const siblings = [sibling("q1", 6000, "rejected"), sibling("q3", 6000, "cancelled"), sibling("q2", 5000, "draft")];
    expect(cumulativeLiveTotalCents({ id: "q2", totalCents: 5000 }, siblings)).toBe(5000);
    expect(requiresApproval({ id: "q2", totalCents: 5000 }, siblings)).toBe(false);
  });

  it("honours a custom threshold", () => {
    expect(requiresApproval({ id: "q", totalCents: 5000 }, [], 5000)).toBe(true);
    expect(requiresApproval({ id: "q", totalCents: 4999 }, [], 5000)).toBe(false);
  });
});

describe("revision and approval validity", () => {
  it("the fingerprint ignores item key order but not values", () => {
    const a = content(15000);
    const b = { revisionsIncluded: 1, deliveryDays: 3, scope: a.scope, discountCents: 0, items: [{ unitCents: 15000, quantity: 1, description: "Conversión de catálogo" }] };
    expect(quoteFingerprint(a)).toBe(quoteFingerprint(b));
    expect(quoteFingerprint(a)).not.toBe(quoteFingerprint(content(14999)));
  });

  it.each([
    ["amount change after approval", content(16000)],
    ["discount after approval", content(15000, { discountCents: 2000 })],
    ["scope change", content(15000, { scope: "Otro alcance" })],
    ["delivery days change", content(15000, { deliveryDays: 5 })],
    ["revisions change", content(15000, { revisionsIncluded: 2 })],
  ])("%s bumps the revision, returns the quote to draft and voids the approval", (_label, next) => {
    const current = { content: content(15000), revision: 2, status: "approved" as const };
    const revised = reviseQuote(current, next);
    expect(revised).toEqual({ ok: true, changed: true, revision: 3, status: "draft" });
    const approvals = [{ revision: 2, decision: "approved" as const }];
    expect(hasValidApproval(2, approvals)).toBe(true);
    expect(hasValidApproval(3, approvals)).toBe(false);
  });

  it("saving identical content keeps revision and status", () => {
    expect(reviseQuote({ content: content(15000), revision: 2, status: "approved" }, content(15000))).toEqual({ ok: true, changed: false, revision: 2, status: "approved" });
  });

  it("accepted, rejected and cancelled quotes cannot be edited", () => {
    for (const status of ["accepted", "rejected", "cancelled"] as const) {
      expect(reviseQuote({ content: content(1000), revision: 1, status }, content(2000)).ok).toBe(false);
    }
  });

  it("only the latest decision for the current revision counts", () => {
    expect(hasValidApproval(1, [{ revision: 1, decision: "approved" }, { revision: 1, decision: "rejected" }])).toBe(false);
    expect(hasValidApproval(1, [{ revision: 1, decision: "changes_requested" }])).toBe(false);
  });

  it("derives the approval state shown to people", () => {
    expect(approvalState({ status: "draft", revision: 1, required: false, approvals: [] })).toBe("not_required");
    expect(approvalState({ status: "draft", revision: 1, required: true, approvals: [] })).toBe("required");
    expect(approvalState({ status: "pending_approval", revision: 1, required: true, approvals: [] })).toBe("pending");
    // Tras "solicitar modificaciones", una nueva solicitud sobre la misma revision vuelve a quedar pendiente.
    expect(approvalState({ status: "pending_approval", revision: 1, required: true, approvals: [{ revision: 1, decision: "changes_requested" }] })).toBe("pending");
    expect(approvalState({ status: "approved", revision: 1, required: true, approvals: [{ revision: 1, decision: "approved" }] })).toBe("approved");
    expect(approvalState({ status: "changes_requested", revision: 1, required: true, approvals: [{ revision: 1, decision: "changes_requested" }] })).toBe("changes_requested");
    expect(approvalState({ status: "rejected", revision: 1, required: true, approvals: [{ revision: 1, decision: "rejected" }] })).toBe("rejected");
    // After a change the old approval no longer applies.
    expect(approvalState({ status: "draft", revision: 2, required: true, approvals: [{ revision: 1, decision: "approved" }] })).toBe("required");
  });
});

describe("quote transitions", () => {
  const ctx = (status: Parameters<typeof checkQuoteAction>[1]["status"], required = false, approved = false) => ({ status, required, approved });

  it("a 25 € draft can be sent and accepted without approval", () => {
    expect(checkQuoteAction("send", ctx("draft"))).toEqual({ ok: true, next: "sent" });
    expect(checkQuoteAction("accept", ctx("sent"))).toEqual({ ok: true, next: "accepted" });
  });

  it("sending or accepting is blocked while approval is required and missing", () => {
    expect(checkQuoteAction("send", ctx("draft", true))).toMatchObject({ ok: false, code: "approval_required" });
    expect(checkQuoteAction("accept", ctx("sent", true))).toMatchObject({ ok: false, code: "approval_required" });
    expect(checkQuoteAction("send", ctx("approved", true, true))).toEqual({ ok: true, next: "sent" });
    expect(checkQuoteAction("accept", ctx("sent", true, true))).toEqual({ ok: true, next: "accepted" });
  });

  it("approval can be requested from draft, changes requested or sent", () => {
    for (const status of ["draft", "changes_requested", "sent"] as const) {
      expect(checkQuoteAction("request_approval", ctx(status, true))).toEqual({ ok: true, next: "pending_approval" });
    }
    expect(checkQuoteAction("request_approval", ctx("accepted", true))).toMatchObject({ ok: false, code: "invalid_state" });
    expect(checkQuoteAction("send", ctx("pending_approval", true))).toMatchObject({ ok: false });
  });

  it("a rejected quote is final", () => {
    for (const action of ["request_approval", "send", "client_response", "accept", "cancel"] as const) {
      expect(checkQuoteAction(action, ctx("rejected"))).toMatchObject({ ok: false, code: "invalid_state" });
    }
  });

  it("the client response keeps negotiating or cancels the quote", () => {
    expect(checkQuoteAction("client_response", ctx("sent"), "negotiating")).toEqual({ ok: true, next: "sent" });
    expect(checkQuoteAction("client_response", ctx("sent"), "declined")).toEqual({ ok: true, next: "cancelled" });
    expect(checkQuoteAction("client_response", ctx("draft"), "negotiating")).toMatchObject({ ok: false });
  });

  it("only a pending quote can receive an owner decision", () => {
    expect(checkOwnerDecision("pending_approval", "approved")).toEqual({ ok: true, next: "approved" });
    expect(checkOwnerDecision("pending_approval", "rejected")).toEqual({ ok: true, next: "rejected" });
    expect(checkOwnerDecision("pending_approval", "changes_requested")).toEqual({ ok: true, next: "changes_requested" });
    expect(checkOwnerDecision("draft", "approved")).toMatchObject({ ok: false, code: "invalid_state" });
  });
});
