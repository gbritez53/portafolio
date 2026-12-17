import { describe, expect, it } from "vitest";
import { formatCents, formatDateTime, formatDay, isHttpLink, parseEurosToCents, retryAfterMessage } from "@/lib/dot/format";

// Intl es-ES separa el simbolo con un espacio duro: se normaliza para comparar.
const plain = (text: string) => text.replace(/\s/g, " ");

describe("formatCents", () => {
  it("formats integer cents as euros in es-ES", () => {
    expect(plain(formatCents(2500))).toBe("25,00 €");
    expect(plain(formatCents(6000))).toBe("60,00 €");
    expect(plain(formatCents(5))).toBe("0,05 €");
    expect(plain(formatCents(-1234))).toBe("-12,34 €");
  });
});

describe("parseEurosToCents", () => {
  it("accepts comma or dot decimals and the euro sign", () => {
    expect(parseEurosToCents("25")).toBe(2500);
    expect(parseEurosToCents("25,5")).toBe(2550);
    expect(parseEurosToCents("25,50 €")).toBe(2550);
    expect(parseEurosToCents("25.50")).toBe(2550);
    expect(parseEurosToCents("1.234,56")).toBe(123456);
    expect(parseEurosToCents(" 0 ")).toBe(0);
  });

  it("rejects empty, negative, text and more than two decimals", () => {
    expect(parseEurosToCents("")).toBeNull();
    expect(parseEurosToCents("-3")).toBeNull();
    expect(parseEurosToCents("abc")).toBeNull();
    expect(parseEurosToCents("2,345")).toBeNull();
    expect(parseEurosToCents("1,2,3")).toBeNull();
  });
});

describe("dates in Europe/Madrid", () => {
  it("shows ISO instants in Madrid time", () => {
    expect(formatDateTime("2026-12-17T10:00:00.000Z")).toContain("11:00");
    expect(formatDateTime("2026-07-01T10:00:00.000Z")).toContain("12:00");
  });

  it("shows date-only values without shifting the day", () => {
    expect(formatDay("2026-12-17")).toBe("17/12/2026");
    expect(formatDay(null)).toBe("—");
  });
});

describe("retryAfterMessage", () => {
  it("tells when to retry", () => {
    expect(retryAfterMessage(30)).toBe("Demasiados intentos. Vuelve a intentarlo dentro de 30 segundos.");
    expect(retryAfterMessage(120)).toBe("Demasiados intentos. Vuelve a intentarlo dentro de 2 minutos.");
    expect(retryAfterMessage(61)).toBe("Demasiados intentos. Vuelve a intentarlo dentro de 2 minutos.");
    expect(retryAfterMessage(null)).toBe("Demasiados intentos. Espera unos minutos antes de volver a intentarlo.");
  });
});

describe("isHttpLink", () => {
  it("only accepts http and https URLs", () => {
    expect(isHttpLink("https://example.test/a")).toBe(true);
    expect(isHttpLink("http://example.test")).toBe(true);
    expect(isHttpLink("javascript:alert(1)")).toBe(false);
    expect(isHttpLink("Carpeta compartida del cliente")).toBe(false);
  });
});
