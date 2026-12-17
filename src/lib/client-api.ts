import { withBase } from "@/lib/base-path";
import { TEAM_MEMBER_REQUIRED } from "@/lib/client-owner";
import { ApiError } from "@/lib/user-vault-api";
import type { Client, ClientPayload, PaymentDraft, Subscription, SubscriptionPayload } from "@/types/client";

// Los clientes viven detras de la boveda: un 401 la bloquea (ApiError) y un 409 TEAM_MEMBER_REQUIRED pide elegir quien eres.

export class ClientApiError extends ApiError {
  readonly code: string | undefined;
  constructor(message: string, status: number, code?: string) {
    super(message, status);
    this.code = code;
  }
}

export function needsTeamMember(reason: unknown): boolean {
  return reason instanceof ClientApiError && reason.code === TEAM_MEMBER_REQUIRED;
}

async function responseError(response: Response): Promise<ClientApiError> {
  try {
    const body = (await response.json()) as { error?: string; code?: string };
    return new ClientApiError(body.error ?? "No se pudo completar la operación.", response.status, body.code);
  } catch {
    return new ClientApiError("No se pudo completar la operación.", response.status);
  }
}

export interface TeamMemberState {
  teamMember: string | null;
  /** Personas del equipo que ya eligio algun usuario. */
  taken: string[];
}

export async function getTeamMemberState(signal?: AbortSignal): Promise<TeamMemberState> {
  const response = await fetch(withBase("/api/user-vault/team-member"), { cache: "no-store", signal });
  if (!response.ok) throw await responseError(response);
  return (await response.json()) as TeamMemberState;
}

export async function claimTeamMember(teamMember: string): Promise<void> {
  const response = await fetch(withBase("/api/user-vault/team-member"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ teamMember }),
  });
  if (!response.ok) throw await responseError(response);
}

export async function getClients(signal?: AbortSignal): Promise<Client[]> {
  const response = await fetch(withBase("/api/user-vault/clients"), { cache: "no-store", signal });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { clients: Client[] }).clients;
}

export async function createClient(payload: ClientPayload): Promise<Client> {
  const response = await fetch(withBase("/api/user-vault/clients"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { client: Client }).client;
}

export async function updateClient(payload: ClientPayload): Promise<Client> {
  const response = await fetch(withBase("/api/user-vault/clients"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { client: Client }).client;
}

/** Pide al servidor que busque y guarde el logo de la web del cliente. */
export async function fetchClientLogo(id: string): Promise<string> {
  const response = await fetch(withBase("/api/user-vault/client-logo"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { logo: string }).logo;
}

export async function deleteClient(id: string): Promise<void> {
  const response = await fetch(withBase("/api/user-vault/clients"), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw await responseError(response);
}

export async function createSubscription(payload: SubscriptionPayload): Promise<Subscription> {
  const response = await fetch(withBase("/api/user-vault/subscriptions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { subscription: Subscription }).subscription;
}

export async function updateSubscription(payload: SubscriptionPayload): Promise<Subscription> {
  const response = await fetch(withBase("/api/user-vault/subscriptions"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { subscription: Subscription }).subscription;
}

export async function deleteSubscription(id: string): Promise<void> {
  const response = await fetch(withBase("/api/user-vault/subscriptions"), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw await responseError(response);
}

export async function registerPayment(draft: PaymentDraft): Promise<Subscription> {
  const response = await fetch(withBase("/api/user-vault/payments"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { subscription: Subscription }).subscription;
}

export async function deletePayment(id: string): Promise<Subscription> {
  const response = await fetch(withBase("/api/user-vault/payments"), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw await responseError(response);
  return ((await response.json()) as { subscription: Subscription }).subscription;
}
