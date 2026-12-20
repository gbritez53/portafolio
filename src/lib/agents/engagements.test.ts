import { describe, expect, it } from "vitest";
import { autonomyExplanation, engagementQuotes, engagementRootId, resolveParentLink } from "@/lib/agents/engagements";
import { formatEuros } from "@/lib/agents/format";

const opportunities = [
  { id: "nova", parentOpportunityId: null },
  { id: "nova-extra", parentOpportunityId: "nova" },
  { id: "nova-other", parentOpportunityId: null },
  { id: "legacy" },
];

describe("engagementRootId", () => {
  it("is the parent for an extension and the opportunity itself otherwise (missing column = independent)", () => {
    expect(engagementRootId({ id: "nova-extra", parentOpportunityId: "nova" })).toBe("nova");
    expect(engagementRootId({ id: "nova", parentOpportunityId: null })).toBe("nova");
    expect(engagementRootId({ id: "legacy" })).toBe("legacy");
  });
});

describe("engagementQuotes", () => {
  const quotes = [
    { id: "q1", opportunityId: "nova", agentId: "dot" },
    { id: "q2", opportunityId: "nova-extra", agentId: "dot" },
    { id: "q3", opportunityId: "nova-other", agentId: "dot" },
    { id: "q4", opportunityId: "unknown", agentId: "dot" },
  ];

  it("groups the root order with its extensions, never by client name", () => {
    expect(engagementQuotes({ opportunityId: "nova-extra", agentId: "dot" }, quotes, opportunities).map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(engagementQuotes({ opportunityId: "nova", agentId: "dot" }, quotes, opportunities).map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(engagementQuotes({ opportunityId: "nova-other", agentId: "dot" }, quotes, opportunities).map((q) => q.id)).toEqual(["q3"]);
  });

  it("treats an opportunity it does not know as its own order and ignores other agents", () => {
    expect(engagementQuotes({ opportunityId: "unknown", agentId: "dot" }, quotes, opportunities).map((q) => q.id)).toEqual(["q4"]);
    expect(engagementQuotes({ opportunityId: "nova", agentId: "other" }, quotes, opportunities)).toEqual([]);
  });
});

describe("resolveParentLink", () => {
  it("accepts no parent", () => {
    expect(resolveParentLink({ childId: "new", requestedParentId: null, opportunities })).toEqual({ ok: true, parentId: null });
  });

  it("links to a root and flattens an extension of an extension to its root", () => {
    expect(resolveParentLink({ childId: "new", requestedParentId: "nova", opportunities })).toEqual({ ok: true, parentId: "nova" });
    expect(resolveParentLink({ childId: "new", requestedParentId: "nova-extra", opportunities })).toEqual({ ok: true, parentId: "nova" });
  });

  it("rejects itself, an unknown (or another agent's) parent and an order that already has extensions", () => {
    expect(resolveParentLink({ childId: "nova-other", requestedParentId: "nova-other", opportunities })).toMatchObject({ ok: false, status: 400 });
    expect(resolveParentLink({ childId: "new", requestedParentId: "someone-else", opportunities })).toMatchObject({ ok: false, status: 404, code: "not_found" });
    expect(resolveParentLink({ childId: "nova", requestedParentId: "nova-other", opportunities })).toMatchObject({ ok: false, status: 409, code: "invalid_state" });
    // Would create a cycle (nova-extra already points to nova).
    expect(resolveParentLink({ childId: "nova", requestedParentId: "nova-extra", opportunities })).toMatchObject({ ok: false, status: 409 });
  });
});

describe("autonomyExplanation", () => {
  it("explains the limit per order, extensions included, from the configured threshold", () => {
    const text = autonomyExplanation(10000);
    expect(text).toContain(`por debajo de ${formatEuros(10000)} acumulados por encargo`);
    expect(text).toContain("incluidas sus ampliaciones");
    expect(text).toContain("aprobación de Gabriel");
    expect(autonomyExplanation(15000)).toContain(formatEuros(15000));
  });
});
