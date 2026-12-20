// Printable content of a quote: exactly what the PDF shows to the client, built from the server-stored quote.
// It is frozen per revision (agent_quote_documents) so a sent quote never changes. It picks fields one by one and
// never spreads the quote: ids, status, evidence, history, notes and instructions stay out. No fiscal data is
// printed because none is configured (no NIF, no address), and no tax breakdown because prices carry no VAT basis.
import type { Quote } from "@/types/agents";

export interface QuoteBusiness {
  name: string;
  email: string;
  phone: string;
  /** Public site without protocol; '' when not configured. */
  website: string;
}

export interface QuoteDocumentLine {
  description: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

export interface QuoteDocumentContent {
  number: string;
  revision: number;
  /** ISO instant the document was frozen; also the PDF creation date. */
  issuedAt: string;
  /** Spanish date in Europe/Madrid, e.g. "20 de diciembre de 2026". */
  issuedLabel: string;
  business: QuoteBusiness;
  /** Commercial name of the agent who prepared it (alias, never the internal handle). */
  preparedBy: string;
  client: string;
  lines: QuoteDocumentLine[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  scope: string;
  deliveryDays: number;
  revisionsIncluded: number;
  conditions: string[];
}

export type QuoteDocumentSource = Pick<
  Quote,
  "number" | "revision" | "clientName" | "items" | "subtotalCents" | "discountCents" | "totalCents" | "scope" | "deliveryDays" | "revisionsIncluded"
>;

const madridDate = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "long", year: "numeric" });

/** Business block from the site config: name, contact e-mail, WhatsApp and the public site. */
export function businessFromSite(site: { name: string; email: string; whatsappDisplay: string; url: string }): QuoteBusiness {
  return {
    name: site.name,
    email: site.email,
    phone: site.whatsappDisplay,
    website: site.url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
  };
}

/** Fixed acceptance text: how to accept and pay. It states no validity period, taxes or terms nobody configured. */
function acceptanceConditions(revision: number): string[] {
  return [
    "Para aceptar el presupuesto, basta con responder al mensaje en el que se ha recibido o confirmarlo por los medios de contacto indicados.",
    "El pago se realiza a través del enlace de pago que se facilita tras la aceptación.",
    `Los importes corresponden a la revisión ${revision} de este presupuesto; cualquier cambio en el alcance da lugar a una nueva revisión.`,
  ];
}

export function buildQuoteDocument(input: { quote: QuoteDocumentSource; business: QuoteBusiness; preparedBy: string; issuedAt: string }): QuoteDocumentContent {
  const { quote } = input;
  return {
    number: quote.number,
    revision: quote.revision,
    issuedAt: input.issuedAt,
    issuedLabel: madridDate.format(new Date(input.issuedAt)),
    business: { name: input.business.name, email: input.business.email, phone: input.business.phone, website: input.business.website },
    preparedBy: input.preparedBy,
    client: quote.clientName,
    lines: quote.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitCents: item.unitCents,
      totalCents: item.quantity * item.unitCents,
    })),
    subtotalCents: quote.subtotalCents,
    discountCents: quote.discountCents,
    totalCents: quote.totalCents,
    scope: quote.scope,
    deliveryDays: quote.deliveryDays,
    revisionsIncluded: quote.revisionsIncluded,
    conditions: acceptanceConditions(quote.revision),
  };
}

/** "1 día", "5 días". */
export const daysLabel = (days: number) => `${days} ${days === 1 ? "día" : "días"}`;
