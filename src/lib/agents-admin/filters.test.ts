import { describe, expect, it } from "vitest";
import {
  activityActionLabel,
  activityEntityLabel,
  activitySourceLabel,
  countBy,
  filterOpportunities,
  groupActivityByDay,
  sortApprovalInbox,
} from "@/lib/agents-admin/filters";
import type { AgentActivity, Opportunity, OpportunityStatus } from "@/types/agents";

const opportunity = (id: string, status: OpportunityStatus, clientAlias: string, extra: Partial<Opportunity> = {}): Opportunity => ({
  id,
  agentId: "agent-1",
  origin: "found",
  detectedAt: "2026-12-01T10:00:00.000Z",
  clientAlias,
  channel: "LinkedIn",
  url: "",
  description: "",
  service: "",
  estimatedCents: null,
  difficulty: "low",
  priority: "medium",
  status,
  notes: "",
  nextFollowUp: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  version: 1,
  ...extra,
});

const activity = (id: string, createdAt: string, source: AgentActivity["source"] = "agent"): AgentActivity => ({
  id,
  agentId: "agent-1",
  actor: source === "agent" ? "agent" : "owner",
  source,
  action: "quote.created",
  entityType: "quote",
  entityId: "q1",
  result: "ok",
  summary: "",
  evidenceText: "",
  evidenceUrl: "",
  createdAt,
});

describe("filterOpportunities", () => {
  const list = [
    opportunity("1", "detected", "Clara", { service: "Catálogo PDF a Excel" }),
    opportunity("2", "negotiating", "Bruno"),
    opportunity("3", "detected", "Álvaro", { notes: "Pide factura" }),
  ];

  it("returns every opportunity for the 'all' filter", () => {
    expect(filterOpportunities(list, "all", "").map((item) => item.id)).toEqual(["1", "2", "3"]);
  });

  it("filters by state", () => {
    expect(filterOpportunities(list, "detected", "").map((item) => item.id)).toEqual(["1", "3"]);
    expect(filterOpportunities(list, "converted", "")).toEqual([]);
  });

  it("searches alias, service and notes ignoring case and accents", () => {
    expect(filterOpportunities(list, "all", "alvaro").map((item) => item.id)).toEqual(["3"]);
    expect(filterOpportunities(list, "all", "EXCEL").map((item) => item.id)).toEqual(["1"]);
    expect(filterOpportunities(list, "negotiating", "clara")).toEqual([]);
  });
});

describe("countBy", () => {
  it("counts rows per key, including keys with zero rows", () => {
    const counts = countBy([{ status: "a" }, { status: "b" }, { status: "a" }], ["a", "b", "c"], (row) => row.status);
    expect(counts).toEqual({ all: 3, a: 2, b: 1, c: 0 });
  });
});

describe("groupActivityByDay", () => {
  it("groups entries by their Madrid calendar day, newest day first, keeping order inside a day", () => {
    const groups = groupActivityByDay([
      activity("late", "2026-12-31T23:30:00.000Z"),
      activity("evening", "2026-12-31T20:00:00.000Z"),
      activity("morning", "2026-12-31T08:00:00.000Z"),
      activity("older", "2026-12-30T08:00:00.000Z"),
    ]);
    expect(groups.map((group) => group.dayKey)).toEqual(["2027-01-01", "2026-12-31", "2026-12-30"]);
    expect(groups[1].entries.map((entry) => entry.id)).toEqual(["evening", "morning"]);
  });

  it("returns no groups for no activity", () => {
    expect(groupActivityByDay([])).toEqual([]);
  });
});

describe("activity labels", () => {
  it("distinguishes what the agent registered from what the server verified", () => {
    expect(activitySourceLabel("agent", "Dot")).toBe("Registrado por Dot");
    expect(activitySourceLabel("server", "Dot")).toBe("Verificado por el servidor");
    expect(activitySourceLabel("agent", "")).toBe("Registrado por el agente");
  });

  it("uses the shared Spanish action labels and falls back to the raw action", () => {
    expect(activityActionLabel("quote.approved")).toBe("Presupuesto aprobado por Gabriel");
    expect(activityActionLabel("custom.thing")).toBe("custom.thing");
  });

  it("names the affected entity in Spanish", () => {
    expect(activityEntityLabel("quote")).toBe("Presupuesto");
    expect(activityEntityLabel("order")).toBe("Pedido");
  });
});

describe("sortApprovalInbox", () => {
  it("puts the oldest pending request first so nothing waits forever", () => {
    const quotes = [
      { id: "new", updatedAt: "2026-12-17T10:00:00.000Z" },
      { id: "old", updatedAt: "2026-12-15T10:00:00.000Z" },
    ];
    expect(sortApprovalInbox(quotes).map((quote) => quote.id)).toEqual(["old", "new"]);
    expect(quotes[0].id).toBe("new");
  });
});
