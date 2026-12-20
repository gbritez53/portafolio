// URLs of the quote PDF endpoints, shared by both panels. The server decides access (owner session or the agent's own
// quotes) and always renders the frozen document of the revision; these helpers only build the address.
export type QuotePdfAudience = "owner" | "agent";

const BASE: Record<QuotePdfAudience, string> = {
  owner: "/admin/api/user-vault/agents/quote-pdf",
  agent: "/api/agent/quote-pdf",
};

export function quotePdfUrl(audience: QuotePdfAudience, quoteId: string, options: { revision?: number; download?: boolean } = {}): string {
  const params = new URLSearchParams({ id: quoteId });
  if (options.revision !== undefined) params.set("revision", String(options.revision));
  if (options.download) params.set("download", "1");
  return `${BASE[audience]}?${params.toString()}`;
}
