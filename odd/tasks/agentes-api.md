# Agents API contract

Contract for `/api/agent/*` (Dot, T1). T2 appends the owner API (`/admin/api/user-vault/agents/*`) below. UI writers (T3/T4) code against this file. Types live in `src/types/agents.ts`.

## Conventions

- JSON in and out. Every response carries `Cache-Control: private, no-store` (agent routes) or `no-store`.
- Money is always integer **cents** (`2500` = 25,00 €). Business dates are ISO-8601 UTC strings; date-only fields are `YYYY-MM-DD` (Madrid calendar). Display timezone: Europe/Madrid.
- Writes (`POST`/`PATCH`/`DELETE`) must send a same-origin `Origin` header (global middleware check → `403 {"error":"Solicitud no permitida."}`).
- Errors: `{ "error": string }` or `{ "error": string, "code": string }`. Messages are Spanish and safe to show.

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | — | Invalid input (message says which field). |
| 401 | — | No valid agent session, agent suspended, or bad credentials. |
| 404 | `not_found` | Record does not exist **or belongs to another agent** (same answer). |
| 409 | `version_conflict` | `expectedVersion` is stale, or the row changed in between. Reload and retry. |
| 409 | `id_conflict` | The client-generated id is already used by another record. Generate a new UUID. |
| 409 | `invalid_state` | The action is not allowed in the current state. |
| 409 | `approval_required` | Cumulative live quotes of the job ≥ threshold and no approval for the current revision. |
| 409 | `quote_not_accepted` / `order_exists` | Order creation rules. |
| 409 | `payment_required` | Delivery before the server has verified the payment. |
| 429 | — | Too many login/redeem attempts (`Retry-After` header, seconds). |
| 503 | — | Database unavailable. |

- **Idempotent creates**: the client generates the `id` (UUID v4). Retrying the same create returns `200` with the existing record (first time `201`) and writes no duplicate activity.
- **Concurrency**: every update sends `expectedVersion` (the `version` it read). Each successful write increments `version`.
- **Server-only data**: owner, permissions, totals, payment status, approval state and activity are always computed by the server. Extra fields such as `totalCents`, `amountCents`, `status: "converted"` or `paymentStatus` sent by the client are ignored or rejected.
- Every successful command writes one `agent_activity` row in the same atomic batch. Rejected commands change nothing.

## Auth (public routes)

Cookie `dc-agent-session`: HttpOnly, SameSite=Strict, Secure in production, `Path=/api/agent`, 12 h sliding. The panel/vault cookies are never accepted here, and the agent cookie never opens `/admin`.

### `GET /api/agent/session` (public)
`200 { "authenticated": boolean }`. No other data. Renews the session when valid.

### `POST /api/agent/session` (public, rate-limited)
Body `{ "handle": "dot", "passphrase": string }` → `200 { "ok": true }` + cookie.
Errors: `400` missing fields; `401 "Identificador o frase de acceso incorrectos, o acceso no activo."` (same message for every failure); `429`.

### `DELETE /api/agent/session` (requires session)
→ `200 { "ok": true }`, cookie cleared, session row deleted.

### `POST /api/agent/invitation` (public, rate-limited)
Redeems the one-time invitation code (typed in a form, never in a URL) and sets the passphrase.
Body `{ "code": string, "passphrase": string (16–256 chars) }` → `200 { "ok": true, "handle": "dot" }`. Does not log in: call `POST /api/agent/session` next.
Errors: `400` (bad code / used / expired → `"La invitación no es válida, ya se usó o ha caducado. Pide una nueva a Gabriel."`, or short passphrase); `429`.
Redeeming revokes previous sessions; a `pending` agent becomes `active`; a `suspended` agent stays suspended.

## Mission

### `GET /api/agent/me`
```json
{
  "agent": { "id": "uuid", "handle": "dot", "displayName": "Dot", "status": "active" },
  "mission": { "goalCents": 6000, "approvalThresholdCents": 10000, "currency": "EUR", "timezone": "Europe/Madrid" },
  "instructions": [AgentInstruction],
  "metrics": AgentMetrics,
  "pending": { "approvals": 0, "interventions": 0 },
  "permissions": { "allowed": [string], "denied": [string] }
}
```
`AgentMetrics` (real only, `simulated = 0`): `goalCents, collectedCents (confirmed payments − refunds), progressPercent (0–100 | null), taxBaseCents | null, vatCents | null (null unless a VAT rate is configured), commissionsCents, expensesCents, marginCents, pendingIncomeCents, quotesSent, salesClosed, jobsInProgress, jobsDelivered, conversionRate (0–1 | null)`, plus `simulated: { collectedCents, payments }` reported apart. Read-only: the agent cannot change goal or threshold.

## Opportunities

`Opportunity`: `id, agentId, origin ("found"|"inbound"), detectedAt, clientAlias, channel, url, description, service, estimatedCents | null, difficulty, priority ("low"|"medium"|"high"), status, notes, nextFollowUp ("YYYY-MM-DD" | null), createdAt, updatedAt, version`.
Status: `detected` Detectada · `analyzed` Analizada · `contacted` Contactada · `negotiating` En negociación · `converted` Convertida · `discarded` Descartada.

### `GET /api/agent/opportunities?status=`
`200 { "opportunities": [Opportunity] }` (newest first).

### `POST /api/agent/opportunities`
Body: `{ id (uuid), clientAlias (1–200), origin?, channel? (≤100), url? (http/https), description? (≤4000), service? (≤300), estimatedCents? (int|null), difficulty?, priority?, status? (not "converted"), notes? (≤4000), nextFollowUp? }` → `201|200 { "opportunity" }`.

### `PATCH /api/agent/opportunities`
Body: `{ id, expectedVersion, ...any subset of the create fields }` → `200 { "opportunity" }`.
`converted` is set only by the server when a quote is accepted; a converted opportunity cannot change status (`409 invalid_state`). The server also moves the status on quote actions: send → `contacted` (from detected/analyzed), client negotiating → `negotiating`, accept → `converted`.

## Quotes

`Quote`: `id, agentId, opportunityId, number ("P-2026-XXXXXX"), clientName, items [{ description, quantity, unitCents }], discountCents, scope, deliveryDays, revisionsIncluded, subtotalCents, totalCents, status, revision, approvalRequired, approvalState, lastDecision ({ id, quoteId, revision, decision, note, createdAt } | null), clientResponse, acceptanceEvidence, acceptanceEvidenceUrl, sentAt, acceptedAt, createdAt, updatedAt, version`.

Status: `draft` Borrador · `pending_approval` Pendiente de aprobación · `approved` Aprobado · `changes_requested` Cambios solicitados · `rejected` Rechazado · `sent` Enviado · `accepted` Aceptado · `cancelled` Cancelado.
`approvalState`: `not_required | required | pending | approved | changes_requested | rejected`.

**Approval rule** (server-enforced, also inside the SQL update): sum of the opportunity's live quotes (excluding `rejected` and `cancelled`, including this one) ≥ `approvalThresholdCents` (default 10000) ⇒ sending and registering acceptance need an approval for the **current revision**. Any change of items, discount, total, scope, delivery days or revisions bumps `revision`, returns the quote to `draft` and voids the previous approval.

### `GET /api/agent/quotes?status=&opportunityId=`
`200 { "quotes": [Quote] }`.

### `POST /api/agent/quotes`
Body: `{ id, opportunityId, items: [{ description (1–300), quantity (int 1–10000), unitCents (int ≥0) }] (1–50), discountCents? (int ≤ subtotal), scope (1–4000), deliveryDays (0–365), revisionsIncluded (0–20) }` → `201|200 { "quote" }` (status `draft`). Totals are recomputed from items.

### `PATCH /api/agent/quotes`
Body: `{ id, expectedVersion, items, discountCents?, scope, deliveryDays, revisionsIncluded }` (full content) → `200 { "quote" }`. Unchanged content returns the quote as is. Editable in draft, pending_approval, approved, changes_requested, sent; otherwise `409 invalid_state`.

### `POST /api/agent/quote-action`
Body: `{ id, expectedVersion, action, ... }` → `200 { "quote" }`.

| `action` | Extra fields | From → to | Notes |
| --- | --- | --- | --- |
| `request_approval` | `note?` | draft, changes_requested, sent → pending_approval | Gabriel decides from the panel. |
| `send` | `channel?` (≤100), `note?` | draft, approved → sent | Records that the agent contacted the client. `approval_required` if blocked. |
| `client_response` | `response` (1–2000), `outcome`: `negotiating` \| `declined` | sent → sent / cancelled | |
| `accept` | `evidence` (1–2000), `evidenceUrl?` (http/https) | sent → accepted | `approval_required` if blocked. Opportunity → converted. |
| `cancel` | `note?` | any editable → cancelled | |

There is no approve/reject action for agents; any other `action` is `400`.

## Orders

`Order`: `id, agentId, quoteId, opportunityId, code ("PED-2026-XXXXXX"), clientName, service, amountCents, paymentStatus ("unpaid"|"paid"|"refunded"), paymentSimulated, workStatus, progressPercent, progressNote, dueOn, revisionsIncluded, revisionsUsed, deliveryNote, deliveredAt, deliverables [{ id, orderId, name, reference, createdAt }], createdAt, updatedAt, version`.
`workStatus`: `pending` Pendiente de empezar · `in_progress` En curso · `ready` Listo para entregar · `delivered` Entregado · `cancelled` Cancelado.
`paymentStatus` is computed from confirmed rows in `agent_payments` (owner/provider only). `paymentSimulated: true` means only a simulated (local test) payment covers it.

### `GET /api/agent/orders`
`200 { "orders": [Order] }`.

### `POST /api/agent/orders`
Body `{ id, quoteId }` → `201|200 { "order" }`. Amount, client, revisions and `dueOn` (today in Madrid + deliveryDays) come from the accepted quote. Errors: `409 quote_not_accepted`, `409 order_exists` (one order per quote).

### `PATCH /api/agent/orders` (progress)
Body `{ id, expectedVersion, workStatus: "in_progress"|"ready", progressPercent? (0–100), progressNote? (≤2000), revisionsUsed? (0–100) }` → `200 { "order" }`. Closed orders → `409 invalid_state`.

### `POST /api/agent/deliverables`
Body `{ id, orderId, name (1–200), reference (1–2048: URL or description) }` → `201|200 { "deliverable" }`. No file upload in V1. Closed orders → `409 invalid_state`.

### `POST /api/agent/deliveries`
Body `{ orderId, expectedVersion, note? (≤2000) }` → `200 { "order" }` (`workStatus: "delivered"`, `progressPercent: 100`). Before the server sees a confirmed payment → `409 payment_required`.

## Interventions

`AgentIntervention`: `id, agentId, entityType ("opportunity"|"quote"|"order"|null), entityId, message, urgency ("normal"|"high"), status ("open"|"resolved"), resolution, resolvedAt, createdAt, version`.

### `GET /api/agent/interventions`
`200 { "interventions": [AgentIntervention] }`.

### `POST /api/agent/interventions`
Body `{ id, message (1–2000), urgency?, entityType?, entityId? }` (both or neither; the entity must belong to the agent) → `201|200 { "intervention" }`.

## Activity (read-only)

`AgentActivity`: `id, agentId, actor ("agent"|"owner"|"system"), source ("agent" = registered by the agent, "server" = verified by the server), action, entityType, entityId, result, summary, evidenceText, evidenceUrl, createdAt`. Owner user ids are never exposed. Labels: `ACTIVITY_ACTION_LABELS`, `ACTIVITY_SOURCE_LABELS` in `src/types/agents.ts`.

### `GET /api/agent/activity?entityType=&entityId=&limit=`
`200 { "activity": [AgentActivity] }` (newest first, `limit` 1–500, default 100). No route updates or deletes activity; the table is append-only (DB triggers).

## Server functions for the owner API (T2)

From `src/lib/server/agents/auth.ts` (owner id = `locals.userId`, recorded in `agent_activity.actor_id`):

- `ensureAgent(handle = "dot", displayName = "Dot", ownerUserId = ""): Promise<string>` creates a `pending` agent without credentials plus default settings (idempotent by handle) and returns its id.
- `createInvitation(agentId, ownerUserId?): Promise<{ code, expiresAt } | null>` returns the plaintext code once; the previous unused invitation is voided.
- `suspendAgent(agentId, ownerUserId?)`, `activateAgent(agentId, ownerUserId?)`: `Promise<AgentStatus | null>`.
- `revokeSessions(agentId, ownerUserId?): Promise<number | null>`.
- `resetAccess(agentId, ownerUserId?): Promise<{ code, expiresAt } | null>`.

From `src/lib/server/agents/queries.ts` (scope `{ agentId }` or `{ allAgents: true }`): `listAgents`, `loadSettings`, `loadOpportunities`, `loadQuotes`, `loadOrders`, `loadPayments`, `loadMetrics`, `loadActivity`, `loadInstructions`, `loadInterventions`. Activity rows: `activityStatement(input, { onlyIfChanged })` and `ACTIVITY_EXISTS` from `activity.ts`. Domain rules: `checkOwnerDecision` (`src/lib/agents/quotes.ts`), `orderPaymentStatus` (`orders.ts`), `computeMetrics` (`metrics.ts`).

Schema notes for T2: `agent_payments` has `UNIQUE(provider, provider_ref)`, `CHECK (simulated = (provider = 'simulated'))` and a partial unique index allowing one confirmed `payment` per order. `agent_quote_approvals` rows are bound to `revision`; an owner decision should insert the row and set the quote status in one batch guarded by `version`.

<!-- T2: append the owner API below this line. -->

# Owner API (T2)

Base path `/admin/api/user-vault/agents/*`. The middleware requires the panel session and the vault session, which sets `locals.userId`. Every route then runs `requireOwner` (`src/lib/server/agents/owner.ts`): `locals.userId` must equal the server env `AGENTS_OWNER_USER_ID` (constant-time comparison). Nothing the client sends decides ownership. The agent cookie never reaches these routes (middleware → `401`).

Owner-specific errors:

| Status | `code` | Meaning |
| --- | --- | --- |
| 403 | `owner_not_configured` | `AGENTS_OWNER_USER_ID` is unset or empty, so everyone is denied. The body also carries `userId` (the caller's own vault user id) so the owner can configure the variable. |
| 403 | `not_owner` | A vault user who is not the owner (no `userId` in the body). |
| 403 | — | The simulated payment route in production (`"El pago simulado solo está disponible en pruebas locales; en producción está desactivado."`). |
| 404 | `not_found` | `"<Entidad> no existe."` |
| 409 | `revision_conflict` | The approval names a quote revision that is no longer current. Nothing is written. |
| 409 | `already_paid` | The order already has a confirmed payment. The body includes the existing `payment`; no second row is written. |
| 409 | `refund_exceeds` | The refund is larger than the net confirmed amount of that order. |
| 409 | `draft_exists` | The sale already has a draft. The body includes `draftId`. |

All the other codes (`version_conflict`, `id_conflict`, `invalid_state`, `payment_required`) mean the same as in the Dot API. Every owner write is one `batch(..., "write")` with its `agent_activity` row (`actor: "owner"`, `source: "server"`; the owner id is stored but never returned). Optional `?agentId=` (UUID) narrows any list; without it, a list covers all agents. Response types are in `src/types/agents.ts` (`OwnerOverview`, `OwnerQuote`, `OwnerOrder`, `SalesReport`, `AgentSale`, `IntegrationStatus`, `AutonomoInvoiceDraftRecord`, `BILLING_STATUS_LABELS`, `SIMULATED_LABEL`, `AGENT_ACCESS_NOTE`).

## Overview

### `GET overview`
`200 OwnerOverview`:
```json
{
  "agents": [AgentOverview],
  "totals": AgentMetrics,
  "simulated": { "label": "Datos simulados (solo pruebas locales): no cuentan como ingresos reales.", "collectedCents": 0, "payments": 0 },
  "pending": { "approvals": 0, "interventions": 0 },
  "recentActivity": [AgentActivity]
}
```
- `AgentOverview` = `Agent` + `lastActivityAt`, `lastSeenAt` (ISO or null), `activeSessions`, `settings: AgentSettings` and `metrics: AgentMetrics` (that agent's real figures; `progressPercent` runs against its own goal). There is no "working" state: show `lastActivityAt`.
- `totals` covers all agents, real figures only. `goalCents` is the sum of the agents' goals. Base and VAT appear only when every agent has the same known VAT rate.
- `recentActivity` holds the latest 20 entries.

## Lists

- `GET opportunities?agentId=&status=` → `{ opportunities: [Opportunity] }`. For an opportunity's history, call `GET activity?entityType=opportunity&entityId=`.
- `GET quotes?agentId=&status=&opportunityId=` → `{ quotes: [OwnerQuote] }`. `OwnerQuote` = `Quote` + `approvals: [QuoteApproval]` (every decision across every revision, oldest first) + `history: [AgentActivity]` (newest first; this is the change history).
- `GET orders?agentId=&workStatus=&paymentStatus=` → `{ orders: [OwnerOrder] }`. `OwnerOrder` = `Order` (it already includes `deliverables`, `deliveredAt` and `deliveryNote`) + `payments: [AgentPayment]` (every row, real and simulated, each with `simulated`) + `history`.
- `GET activity?agentId=&entityType=&entityId=&limit=` (`limit` 1–500, default 100) → `{ activity: [AgentActivity] }`. This route is read-only, and the table is append-only.

Invalid filter values return `400`.

## Approval inbox

### `GET approvals?agentId=`
`{ quotes: [OwnerQuote] }`, containing only quotes with `status: "pending_approval"`.

### `POST approvals`
Body: `{ quoteId, expectedVersion, revision, decision: "approved"|"rejected"|"changes_requested", note? (≤2000), instruction? (≤2000) }` → `200 { quote: OwnerQuote, instruction?: AgentInstruction }`.
- `revision` must be the revision the owner is looking at. If it is not, the response is `409 revision_conflict`. A stale `expectedVersion` gives `409 version_conflict`. A quote that is not `pending_approval` gives `409 invalid_state`. A rejected decision writes nothing.
- The quote moves to `approved` / `rejected` / `changes_requested`, and a row is inserted into `agent_quote_approvals` for that revision. An approval only counts for that revision: any later content change bumps the revision and voids it.
- `instruction`, if present, creates an active instruction for the agent in the same batch. This is "Añadir instrucciones".
- Activity actions: `quote.approved`, `quote.rejected`, `quote.changes_requested` (plus `instruction.created`).

## Sales

### `GET sales`
`200 SalesReport`:
```json
{
  "real": { "totals": SalesTotals, "sales": [AgentSale] },
  "simulated": { "label": "...", "totals": SalesTotals, "sales": [AgentSale] },
  "note": "..."
}
```
- `SalesTotals`: `collectedCents, taxBaseCents|null, vatCents|null, commissionsCents, expensesCents, marginCents`. Real totals come from the real metrics of all agents, including expenses not linked to an order. Simulated totals never carry tax figures.
- `AgentSale` (one per order with a confirmed payment):
  - Order and source: `orderId, orderCode, agentId, agentName, quoteId, quoteNumber, clientName, service, amountCents`.
  - Payment: `paymentStatus`, `simulated`, `paidAt`.
  - Money: `collectedCents` (net of refunds, in its own class), `taxBaseCents|null`, `vatCents|null` (only when the agent's VAT rate is set), `commissionsCents`, `expensesCents`, `marginCents`.
  - Billing: `billingStatus`, `draftId|null`.
- `billingStatus`: `not_collected` "Sin cobro confirmado" (for example, refunded), `ready_for_draft` "Pendiente de preparar borrador", or `draft_prepared` "Borrador preparado". It is derived from the owner's row in `autonomo_invoice_drafts`; `autonomo_invoices` is never touched.

## Settings

- `GET settings?agentId=` (required) → `{ settings: AgentSettings }`.
- `PATCH settings`: body `{ agentId, expectedVersion, goalCents?, approvalThresholdCents?, vatRateBps? }`.
  - Money values are integer cents (`0`–`1e9`). `vatRateBps` is in basis points `0–10000`, or `null` for unknown.
  - Response: `200 { settings }`.
  - Errors: `400` for non-integer, negative or string values; `409 version_conflict`.
  - Activity: `settings.updated`.
  - Dot sees the new values read-only in `GET /api/agent/me`.

## Access

### `GET access`
`{ agents: [Agent + lastActivityAt, lastSeenAt, activeSessions], permissions: { allowed, denied }, note: "Estos controles afectan al acceso al panel y no controlan directamente el agente de ChatGPT." }`. Codes are never returned here.

### `POST access`
Body `{ action, agentId? }` (`agentId` is required for every action except `ensure`). Every response includes `agent` with the shape above.

| `action` | Extra response | Notes |
| --- | --- | --- |
| `ensure` | — | Registers Dot (`pending`, no credential) plus its default settings. Idempotent. |
| `invite` | `invitation: { code, expiresAt (ISO) }` | **Shown only in this response.** Only its hash is stored. Single use, 24 h. Any previous unused code is voided. |
| `suspend` | — | Closes every session. |
| `activate` | — | An agent with no credential stays `pending`. |
| `revoke_sessions` | `revoked: number` | |
| `reset` | `invitation` | Clears the credential and sessions, then issues a new code (shown once). |

Errors: `400` unknown action or missing `agentId`; `404` unknown agent.

## Instructions

- `GET instructions?agentId=&active=true|false` → `{ instructions: [AgentInstruction] }`.
- `POST instructions`: body `{ id, agentId, body (1–2000) }` → `201|200 { instruction }`. The create is idempotent by `id`. Errors: `404` unknown agent; `409 id_conflict`.
- `PATCH instructions`: body `{ id, expectedVersion, body?, active? }` → `200 { instruction }`.
  - `active: false` is a soft deactivation; `true` reactivates.
  - Activity: `instruction.updated`, `instruction.deactivated`, or `instruction.activated`.
- There is no `DELETE`, so history is never removed. Dot only sees active instructions.

## Interventions

- `GET interventions?agentId=&status=open|resolved` → `{ interventions }`.
- `PATCH interventions`: body `{ id, expectedVersion, resolution (1–2000) }` → `200 { intervention }` (`status: "resolved"`).
  - Errors: `409 version_conflict`; `409 invalid_state` if already resolved.
  - Activity: `intervention.resolved`. Dot sees the resolution.

## Expenses

- `GET expenses?agentId=&orderId=` → `{ expenses: [AgentExpense] }`.
- `POST expenses`: body `{ id, agentId, orderId? (must belong to that agent), description (1–300), amountCents (> 0), incurredOn? ("YYYY-MM-DD", default today in Madrid) }` → `201|200 { expense }`.
  - Expenses are always real (`simulated: false`).
  - Activity: `expense.recorded`.

## Payments (payments port)

The provider interface lives in `src/lib/server/agents/payments/`:
- `PaymentProvider.register(command)` returns `{ providerRef, status, confirmedAt }`.
- `manual` is a real payment confirmed by the owner.
- `simulated` is for local tests only: it throws `PaymentProviderUnavailable` when `import.meta.env.PROD` is true. Its rows have `provider: "simulated"` and `simulated: 1`.
- `stripe` is a commented stub (not implemented).

`recordPayment` is idempotent through three constraints:
- the primary key `id`;
- `UNIQUE(provider, provider_ref)` (`provider_ref` = `manual_<id>` / `sim_<id>`);
- the partial unique index that allows one confirmed `payment` per order.

Payment activity is written on the order (`entityType: "order"`): `payment.confirmed`, `payment.simulated` or `payment.refunded`.

- `GET payments?agentId=&orderId=` → `{ payments: [AgentPayment] }`.

### `POST payments`
Body:
- `{ action: "confirm", id, orderId, commissionCents? (≤ amount), note? (≤500) }`. The amount always comes from the order; a client amount is ignored.
- `{ action: "refund", id, orderId, amountCents (> 0), note? }`. The refund uses the provider of the original payment. Refunding a simulated payment in production gives `403`.

Responses:

| Case | Status | Body |
| --- | --- | --- |
| New row | `201` | `{ outcome: "created", payment, order: OwnerOrder }` |
| Retry with the same `id` | `200` | `{ outcome: "existing", payment, order }` |
| The order is already paid (new `id`) | `409` | `{ code: "already_paid", payment: <existing> }` |
| Refund larger than the net collected | `409` | `{ code: "refund_exceeds" }` |

Other errors:
- `409 invalid_state`: the order is cancelled, the order is 0 €, or a refund is requested on an order with no confirmed payment.
- `404`: unknown order.
- `409 id_conflict`: the `id` belongs to another record.

### `POST simulated-payment`
"Simular pago (solo pruebas locales)". Body `{ id, orderId }`. The responses are the same as `POST payments` with `confirm`. In production it always returns `403`, and the provider itself refuses as well. A simulated payment unlocks delivery (`paymentSimulated: true`) but never counts in `collectedCents`, progress, margin or real sales; it appears only in the `simulated` blocks.

### Future Stripe webhook (not implemented)
Stripe confirmations will come in on their own dedicated route (for example `/api/webhooks/stripe`, `POST` only), which verifies the `Stripe-Signature` header over the raw body before reading anything. The middleware's general Origin check will need an explicit, narrow exemption for that exact path. That exemption does not exist yet; nothing in the middleware changed. The confirmation is idempotent by `(provider, provider_ref)`.

## Integrations

### `GET integrations`
`{ integrations: [IntegrationStatus] }`. Each entry has `id`, `name`, `status`, `statusLabel` and `description`. The list is static; no external service is called.

| `id` | `status` |
| --- | --- |
| `simulated_payments` | `local_only` (`disabled` in production) |
| `stripe` | `not_configured` |
| `email` | `not_configured` |
| `contact_form` | `not_connected` |
| `file_storage` | `not_configured` |

# Autónomo drafts (T2; T5 builds the UI and the browser crypto)

`/admin/api/user-vault/autonomo-drafts` uses the vault session; the middleware sets `locals.userId`. The table is `autonomo_invoice_drafts`:
- Columns: `id`, `user_id`, `source_kind`, `source_id`, `payload`, `payload_iv`, `payload_version`, `created_at`, `updated_at`.
- `UNIQUE(user_id, source_kind, source_id)`.
- Index on `(source_kind, source_id)`.

It is separate from `autonomo_invoices`, so drafts never enter tax calculations. The payload is sealed in the browser with the vault DEK using AAD `aut-draft:v1:{userId}:{draftId}`; the server never decrypts it. `AutonomoInvoiceDraftRecord` = `{ id, sourceKind, sourceId, payload, payloadIv, payloadVersion, createdAt, updatedAt }`.

### `GET autonomo-drafts`
`{ drafts: [AutonomoInvoiceDraftRecord] }`, the caller's own drafts only.

### `POST autonomo-drafts`
Body: `{ id (uuid), sourceKind: "agent_order", sourceId (order uuid), payload (base64), payloadIv (16 base64 chars) }`.

| Case | Status | Body |
| --- | --- | --- |
| Created | `201` | `{ draft }`. Activity `autonomo.draft_prepared` is written on the order. Dot sees only that a draft exists, never its content. |
| Retry with the same `id` | `200` | `{ draft }`, the stored draft, unchanged. |
| The same sale with another `id` | `409` | `{ code: "draft_exists", draftId }` |
| Unknown `sourceKind` | `400` | |
| Caller is not the owner, or the owner variable is unset | `403` | |
| Bad `id`, `sourceId` or sealed fields | `400` | |
| Unknown order | `404` | |
| Order not paid | `409 payment_required` | A simulated payment counts as paid here, because the drafted sale is flagged `simulated` in `GET agents/sales`. |
| The `id` is used by another draft | `409 id_conflict` | |

### `DELETE autonomo-drafts`
Body `{ id }` → `200 { ok: true }`. Only the caller's own draft is deleted; another user's draft, or a missing one, gives `404`. For `agent_order` drafts it writes the activity `autonomo.draft_deleted`.
