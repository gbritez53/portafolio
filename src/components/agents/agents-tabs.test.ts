import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ViewTabs } from "@/components/agents/AgentsPage";

const counts = { opportunities: 2, quotes: 4, orders: 3, sales: 1, testSales: 2, activity: 134 };
const render = (environment: string, totals = counts, pendingApprovals = 1) =>
  renderToStaticMarkup(createElement(ViewTabs, { value: "orders", onChange: vi.fn(), counts: totals, pendingApprovals, environment }));
const tab = (markup: string, id: string) => markup.split(`id="agents-tab-${id}"`)[1].split("</button>")[0];

describe("Agent navigation", () => {
  it("shows each total, preserves pending approvals and distinguishes simulated sales", () => {
    const markup = render("preview");
    for (const [id, count] of Object.entries({ opportunities: 2, quotes: 4, orders: 3, sales: 2, activity: 134 })) {
      expect(tab(markup, id)).toContain(`>${count}<`);
    }
    expect(tab(markup, "orders")).toContain('aria-selected="true"');
    expect(tab(markup, "quotes")).toContain("pendiente de aprobación");
    expect(tab(markup, "sales")).toContain("de prueba");
    expect(tab(render("production"), "sales")).toContain(">1<");
    expect(tab(render("production"), "sales")).not.toContain("de prueba");
  });

  it("keeps empty sections free of badges", () => {
    const markup = render("preview", { opportunities: 0, quotes: 0, orders: 0, sales: 0, testSales: 0, activity: 0 }, 0);
    expect(markup).not.toContain(">0<");
    expect(markup).not.toContain("<span");
  });
});
