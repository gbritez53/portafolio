import { describe, expect, it } from "vitest";
import {
  approvalThresholdLabel,
  bpsToInput,
  centsToInput,
  formatCents,
  formatDateTime,
  formatDay,
  formatRate,
  madridDayKey,
  parseEurosInput,
  parsePercentToBps,
  safeExternalUrl,
} from "@/lib/agents-admin/format";

const plain = (value: string) => value.replace(/\s/g, " ");

describe("formatCents", () => {
  it("formats integer cents as euros in es-ES", () => {
    expect(plain(formatCents(2500))).toBe("25,00 €");
    expect(plain(formatCents(-500))).toBe("-5,00 €");
  });

  it("shows a dash for unknown amounts instead of inventing one", () => {
    expect(formatCents(null)).toBe("—");
    expect(formatCents(undefined)).toBe("—");
  });
});

describe("dates in Europe/Madrid", () => {
  it("formats an ISO instant in Madrid time", () => {
    // 23:30 UTC on 31 Dec is already 1 Jan 00:30 in Madrid (UTC+1 in winter).
    const text = formatDateTime("2026-12-31T23:30:00.000Z");
    expect(text).toContain("2027");
    expect(text).toContain("00:30");
  });

  it("returns a dash for missing or invalid instants", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("not a date")).toBe("—");
  });

  it("formats date-only keys without shifting the calendar day", () => {
    expect(formatDay("2026-12-17")).toMatch(/17/);
    expect(formatDay("2026-12-17")).toMatch(/2026/);
    expect(formatDay(null)).toBe("—");
    expect(formatDay("17/12/2026")).toBe("—");
  });

  it("derives the Madrid calendar day of an instant", () => {
    expect(madridDayKey("2026-12-31T23:30:00.000Z")).toBe("2027-01-01");
    expect(madridDayKey("2026-07-01T21:59:00.000Z")).toBe("2026-07-01");
    expect(madridDayKey("2026-07-01T22:00:00.000Z")).toBe("2026-07-02");
  });
});

describe("formatRate", () => {
  it("formats a 0..1 rate as a percentage", () => {
    expect(plain(formatRate(0.5))).toBe("50 %");
    expect(plain(formatRate(1 / 3))).toBe("33,3 %");
  });

  it("shows a dash when no rate exists yet", () => {
    expect(formatRate(null)).toBe("—");
  });
});

describe("parseEurosInput", () => {
  it("parses Spanish and plain decimal inputs into integer cents", () => {
    expect(parseEurosInput("25")).toBe(2500);
    expect(parseEurosInput("25,5")).toBe(2550);
    expect(parseEurosInput("25,50 €")).toBe(2550);
    expect(parseEurosInput("1.234,56")).toBe(123456);
    expect(parseEurosInput("19.99")).toBe(1999);
    expect(parseEurosInput("0")).toBe(0);
  });

  it("rejects empty, negative, non numeric and over-precise values", () => {
    expect(parseEurosInput("")).toBeNull();
    expect(parseEurosInput("-5")).toBeNull();
    expect(parseEurosInput("abc")).toBeNull();
    expect(parseEurosInput("1,234")).toBeNull();
    expect(parseEurosInput("12,3,4")).toBeNull();
  });

  it("round-trips with centsToInput", () => {
    expect(centsToInput(6000)).toBe("60,00");
    expect(parseEurosInput(centsToInput(10050))).toBe(10050);
  });
});

describe("VAT rate in basis points", () => {
  it("treats an empty field as an unknown rate", () => {
    expect(parsePercentToBps("")).toEqual({ ok: true, value: null });
    expect(parsePercentToBps("  ")).toEqual({ ok: true, value: null });
  });

  it("parses percentages into basis points", () => {
    expect(parsePercentToBps("21")).toEqual({ ok: true, value: 2100 });
    expect(parsePercentToBps("10,5")).toEqual({ ok: true, value: 1050 });
    expect(parsePercentToBps("0")).toEqual({ ok: true, value: 0 });
  });

  it("rejects values outside 0–100 or not numeric", () => {
    expect(parsePercentToBps("101")).toEqual({ ok: false });
    expect(parsePercentToBps("-1")).toEqual({ ok: false });
    expect(parsePercentToBps("veinte")).toEqual({ ok: false });
  });

  it("renders basis points back into the input", () => {
    expect(bpsToInput(2100)).toBe("21");
    expect(bpsToInput(1050)).toBe("10,5");
    expect(bpsToInput(null)).toBe("");
  });
});

describe("safeExternalUrl", () => {
  it("keeps http and https links written by the agent", () => {
    expect(safeExternalUrl("https://example.com/oferta")).toBe("https://example.com/oferta");
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com/");
  });

  it("refuses any other scheme or text so it never becomes a clickable link", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,hi")).toBeNull();
    expect(safeExternalUrl("Entregado por correo")).toBeNull();
    expect(safeExternalUrl("")).toBeNull();
  });
});

describe("approvalThresholdLabel", () => {
  const agent = (approvalThresholdCents: number) => ({ settings: { approvalThresholdCents } });

  it("shows the configured limit instead of a fixed 100 €", () => {
    expect(approvalThresholdLabel([agent(15000)])).toBe(formatCents(15000));
  });

  it("speaks of each agent's limit when they differ, and of the configured limit when none is loaded", () => {
    expect(approvalThresholdLabel([agent(10000), agent(20000)])).toBe("el límite de cada agente");
    expect(approvalThresholdLabel([])).toBe("el límite configurado");
  });
});
