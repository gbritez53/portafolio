# Agentes y espacio de trabajo de Dot

Objective: owner-only "Agentes" tab in /admin, an independent /dot workspace with its own revocable agent auth, and an Autónomo "Ventas de agentes" view with browser-encrypted invoice drafts. First local, persistent, verifiable version.
Branch: `feat/agentes` (from main 6cb9411) · Delivery: work-unit commits, merge to main only when the user asks ("No hagas push") · Tests: `npm test` (vitest, src/**/*.test.ts, node env, in-memory libsql via `vi.stubEnv("TURSO_DATABASE_URL", ":memory:")`).

## Specs

Section numbers refer to the verbatim request in L1. Quoted fragments are the user's words.

- **S1 Análisis** (§1) — analyze before modifying; brief solution summary, then implement "sin esperar confirmaciones rutinarias". Respect conventions, keep all current features.
- **S2 Negocio** (§2) — "Objetivo inicial: 60 € cobrados." "Inversión inicial: 0 €." "Presupuestos inferiores a 100 €: autónomos." "Presupuestos de 100 € o superiores: aprobación de Gabriel." "Moneda: EUR." "Zona horaria: Europe/Madrid." Multi-agent ready, only Dot at first.
- **S3 Arquitectura** (§3) — new "Agentes" tab in /admin via the React switcher, sixth section "sin romper el diseño móvil"; independent route "/dot" with "autenticación completamente independiente"; "Dot nunca debe necesitar mi contraseña maestra, mi passkey, mi bóveda ni mi sesión administrativa."
- **S4 Panel Agentes** (§4) — views RESUMEN, OPORTUNIDADES, PRESUPUESTOS (+ "bandeja de aprobaciones": "Aprobar. Rechazar. Solicitar modificaciones. Añadir instrucciones."), PEDIDOS, VENTAS, ACTIVIDAD, CONFIGURACIÓN, with the fields and states listed in §4. "No muestres estados ficticios como "Dot está trabajando"". Opportunity states: "Detectada. Analizada. Contactada. En negociación. Convertida. Descartada." "Los presupuestos de 100 € o superiores deben quedar bloqueados hasta mi aprobación." "El servidor debe aplicar esta regla, incluyendo modificaciones posteriores, descuentos y ampliaciones del mismo trabajo." "Una modificación relevante invalida la aprobación anterior." "No inventes importes fiscales desconocidos." "El progreso hacia los 60 € se calcula únicamente con cobros reales confirmados, descontando devoluciones." "El historial debe generarse desde el servidor." "Dot no podrá borrar ni modificar el historial de auditoría." Configuration controls with the note that they "afectan al acceso al panel y no controlan directamente el agente de ChatGPT".
- **S5 Espacio /dot** (§5) — sections and main actions listed in §5; browser-agent friendly (semantic HTML, explicit labels, stable ids, clear messages, keyboard, no hover-only actions). "No simules el envío de correos, la comunicación con clientes ni la ejecución de trabajos que ocurren fuera del sistema." "Distingue claramente entre acciones registradas por Dot y eventos verificados automáticamente por el servidor."
- **S6 Seguridad** (§6) — every requirement and every "Dot no podrá" item in §6; "No debilites el middleware actual"; "No confíes en datos enviados por el frontend para determinar el propietario, los permisos o el estado de un pago."; "No asumas que cualquier usuario que desbloquee su bóveda es el propietario de Diseño Creativo."
- **S7 Base de datos** (§7) — integer cents, stable ids, indexes, uniqueness, atomic batches, idempotency, concurrency control, isolation. "No reutilices la tabla de pagos de suscripciones para registrar encargos puntuales." "No alteres destructivamente las tablas actuales." "No ejecutes migraciones contra producción."
- **S8 Autónomo** (§8) — view "Ventas de agentes"; "Permite preparar un borrador privado para revisión." Drafts "persistirse por separado y quedar excluidos de los cálculos fiscales"; encrypted in the browser after unlocking the vault; "Evita importar una misma venta dos veces."; "Dot nunca debe obtener las claves de cifrado ni acceder al contenido privado de Autónomo."
- **S9 Integraciones** (§9) — decoupled provider interfaces; "proveedor de pagos simulado exclusivamente para pruebas locales", "aislada de producción y claramente identificada"; "Nunca permitas que un pago simulado aumente el contador de ingresos reales." Future webhooks need their own route and cryptographic verification without disabling general protections.
- **S10 Diseño** (§10) — reuse the panel's visual system (lucide-react), empty states, progress, filters, desktop and mobile; "Toda la interfaz debe estar en español." Prototype `~/Desktop/Diseno-Creativo-Dot.html` is a reference only; the request wins on conflicts.
- **S11 Escenario** (§11) — the 15-step scenario with Clara (catalog PDF of 80 products → Excel, 25 €) plus every "Comprueba también" item, with fictitious data only.
- **S12 Entrega** (§12) — local only; "No ejecutes npm run build ni astro build."; "Escribe pruebas antes de implementar las reglas de negocio."; "No utilices bases de datos reales para las pruebas."; no push, deploy, paid services, real clients or charges, unnecessary dependencies, secrets, second AI agent or paid AI APIs. Final report with the 10 listed items.

## Decisions (assumptions, marked)

- **D1 (assumption)** Owner identity: server env `AGENTS_OWNER_USER_ID` (a vault user id). Admin agent APIs live under `/admin/api/user-vault/agents/*`, so they need the panel session plus the vault session, plus `locals.userId === AGENTS_OWNER_USER_ID`. Unset means everybody is denied (deny by default). The `vault_users.team_member` self-asserted link is not used for ownership.
- **D2 (assumption)** Agent boundary: page `/dot` and API `/api/agent/*`. A separate HttpOnly cookie `dc_agent_session` holds a hashed token in `agent_sessions`. The middleware gains an independent branch that resolves it into `locals.agentId`; the existing admin branches are unchanged. The `/api/` Origin check still covers agent writes.
- **D3 (assumption)** Linking: the owner creates a one-time invitation code (shown once, stored hashed, expiring, typed into a form and never put in a URL). Dot redeems it at /dot by choosing a passphrase (stored with the panel-password hash). Login is the agent handle plus the passphrase, rate-limited. "Restablecer" revokes the credential and the sessions and issues a new invitation.
- **D4 (assumption)** Approval scope: the threshold applies to the cumulative total of the opportunity's live quotes (same job). An approval is bound to the quote's revision; any change to items, total or scope bumps the revision and voids it.
- **D5 (assumption)** Simulated payments are allowed only when `import.meta.env.PROD` is false. They are triggered by the owner from the panel, stored with `simulated = 1`, unlock the workflow (delivery) and are excluded from every real metric.
- **D6 (assumption)** In V1 deliverables are references (name and link or description). Private file upload is pending, behind a storage port.

## Architecture (binding for every task)

- **Domain (pure, tested first)** `src/types/agents.ts`, `src/lib/agents/*`: money in integer cents; quote totals from line items; approval requirement = cumulative live quotes of the same opportunity ≥ `approval_threshold_cents` (default 10000); `revision` + content hash per quote; approval valid only for the current revision; state machines; metrics computed from rows (real = `simulated = 0`; collected = confirmed payments − refunds).
- **Agent auth (server)** `src/lib/server/agents/*`. It reuses `tokenHash` (site-session), `hashPanelPassword`/`verifyPanelPassword` (panel-password), `consumeAttempt`/`resetAttempts` (rate-limit) and `safeEqual`.
  - Invitation code: 32 random bytes, base64url, stored as its sha256, single use, expires after 24 h, shown once to the owner, typed into a form (never in a URL).
  - Redeeming sets the agent passphrase (≥ 16 chars, scrypt).
  - Login: agent handle + passphrase. Rate keys `agent:{ip}` and `agent:global`.
  - Session cookie `dc-agent-session`: httpOnly, sameSite strict, secure in PROD, path `/api/agent`, 12 h sliding.
  - The session row stores only the token hash. Suspending the agent or "revocar" deletes the sessions. "Restablecer" also clears the credential.
- **Middleware**: a new, independent branch for `/api/agent/*`. Public paths are only `POST /api/agent/session` (login), `POST /api/agent/invitation` (redeem) and `GET /api/agent/session` (status, no data). Every other path requires a valid agent session plus an active agent and sets `locals.agentId`; otherwise 401. The existing admin branches stay unchanged, and the `/api/` Origin check keeps covering agent writes.
- **Owner (server)**: `AGENTS_OWNER_USER_ID` env equals `locals.userId` under `/admin/api/user-vault/agents/*`. Unset means 403 for everyone.
- **APIs**:
  - `/api/agent/*` (Dot): only its own rows (`agent_id = locals.agentId`). No route can approve, confirm payments, change settings or delete activity.
  - `/admin/api/user-vault/agents/*` (owner): overview, lists, approvals, instructions, settings, access (invite, suspend, revoke, reset), interventions, manual payment and refund, simulated payment (only `!import.meta.env.PROD`), sales.
- **Writes**: client-generated UUIDs with `INSERT … ON CONFLICT(id) DO NOTHING` (idempotent retries); `version` + `expectedVersion` for concurrency (409). One `database.batch(..., "write")` per command, which includes its `agent_activity` row.
- **Payments port** `src/lib/server/agents/payments/*`: `PaymentProvider` interface; `simulated` provider (non-PROD only, `simulated = 1`); `manual` (owner-confirmed real payment). Stripe and webhooks are future work, each on its own route with signature verification. `UNIQUE(provider, provider_ref)` makes payments idempotent, and an order cannot be paid twice.
- **Autónomo drafts**: table `autonomo_invoice_drafts(id, user_id, source_kind, source_id, payload, payload_iv, payload_version, created_at, updated_at, UNIQUE(user_id, source_kind, source_id))`, owner-only for `agent_order`. A new blob type and AAD `aut-draft:v1:{u}:{id}`. It is never loaded into `autonomo.invoices`, so taxes are untouched.
- **Pages**: `src/pages/dot/index.astro` (client:only React, its own fetch prefix `/api/agent`), plus an "Agentes" tab in `Dashboard` (SectionSwitcher generalised to N sections).

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T0 | S1 | inline + explorer (map) | done | — |
| T1 | S2, S3, S5–S7, S9, S11–S12 | delegated (writer, context backstop) | done (RED: 3 domain files missing → GREEN; 84 tests) | see L3 |
| T2 | S4, S6–S9, S11 | delegated (writer, context backstop; after T1) | done (RED: scenario modules missing; mutation checks 2/1/1/1 fail) | see L5 |
| T3 | S3, S4, S10 | delegated (writer, parallel with T4/T5) | done (RED: helpers missing → 41 tests GREEN) | cf37deb, 84af238, bd31e8d |
| T4 | S5, S10 | delegated (writer, parallel with T3/T5) | done (RED: format/rules missing → 19 tests GREEN) | 567ef83 |
| T5 | S8, S10 | delegated (writer, parallel with T3/T4) | done (RED: draft-blob missing → 9 tests GREEN) | a16dc0e |
| T6 | all | delegated (independent verifier, Risk items 1–2) | done (no blockers; S1–S12 PASS) | 1633e97 |

- **T1**: types + pure domain rules (tests first), agent tables in `turso.ts`, agent auth (invitation, credential, session), middleware branch, `/api/agent/*` Dot API, and the API contract in `odd/tasks/agentes-api.md`.
- **T2**: owner API `/admin/api/user-vault/agents/*`, payments port + simulated provider, sales endpoint, `autonomo_invoice_drafts` table + endpoint, and the end-to-end §11 scenario test over the handlers.
- **T3**: admin "Agentes" tab UI (7 views) + six-section switcher.
- **T4**: the `/dot` workspace UI.
- **T5**: Autónomo "Ventas de agentes" view + browser-encrypted drafts.
- **T6**: independent verifier over the whole feature.

Route evidence: the parent context is past the long-session backstop, so T1 and T2 are delegated sequentially (T2 depends on T1's schema and helpers). T3, T4 and T5 are independent UI units with disjoint edit surfaces and several hundred lines each, launched in parallel after T2.

## Log

- **L1** (2026-12-17) — verbatim request: see `odd/tasks/agentes-request.md` (copied byte for byte from the user's message, including the prototype note) plus the line "Usa ODD para implementarlo, nada de SDD".
- **L2** — Explorer map: sessions are a 32-byte base64url token stored as sha256 (`tokenHash`); panel cookie options are inline in `api/site-session.ts:13`, `vaultCookieOptions` is exported; scrypt `hashPanelPassword`/`verifyPanelPassword`; `consumeAttempt(key, limit, windowMs)`; Autónomo blobs are AES-GCM with AAD `prefix:v1:user:id`, and `decodeInvoiceBlob` drops unknown shapes; `AutonomoView` has no tabs (a radiogroup pill can serve as a tab bar); strict self-only meta CSP on every page; `output: 'static'` + `prerender = false` per route; vitest is node env, `.ts` tests only, Web Crypto available. No local `.env` (tests use in-memory libsql; local manual testing should use `TURSO_DATABASE_URL=file:...`).
- **L3** — T1 done. 15 additive tables (activity append-only via triggers; one confirmed payment per order via partial unique index; `simulated = (provider = 'simulated')` CHECK); auth in `src/lib/server/agents/auth.ts` (`ensureAgent`, `createInvitation`, `suspendAgent`, `activateAgent`, `revokeSessions`, `resetAccess`); middleware gets +1 branch before the admin ones; Dot API in `src/pages/api/agent/*`; contract in `odd/tasks/agentes-api.md`. Parent spot check: `npm test` 40 files / 310 tests, `tsc` 0. Writer deviations: redeem does not log in (separate login); logout requires a session; approval enforced in JS and in SQL. Open (deferred, non-blocking): VAT assumed included in collected amounts (matches prototype 25 € = 20,66 + 4,34); refund then re-charge of the same order blocked by the one-confirmed index; acceptance on a discarded opportunity turns it converted.
- **L4** — Independent verifier on T1 (a0d57aa): no blockers. 14 probes plus a race probe pass. These are committed as `t1-regression.test.ts` and `approval-race.test.ts`. Advisories:
  - A send blocked by the SQL guard returns `version_conflict`.
  - A 0 € quote counts as paid.
  - The cumulative rule is per opportunity.
  - A draft sibling blocks acceptance.
  - The rate-limit IP uses `x-forwarded-for`, as in site-session.

  The RDD review of T1 was granted by the user, but START failed with `lens_context_budget_exceeded` (4434 lines), and no authority was created. Remedy: the unpushed history is split into smaller work-unit commits, which are reviewed one by one.
- **L5** — T2 done: owner API (15 routes, `AGENTS_OWNER_USER_ID` + `safeEqual`, 403 if unset), payments port (manual, plus a simulated provider denied in PROD and a Stripe stub), `autonomo_invoice_drafts` + endpoint, §11 scenario test (26 tests). Parent spot check: 43 files / 351 tests, tsc 0.
  - Writer deviations: overview sums the agents' goals; drafts are allowed on simulated-paid orders (flagged simulated); payment/draft activity rows are visible to Dot (existence only); optional `vatRateBps` setting.
  - Open: Dot sees the "borrador preparado" activity row; global vs per-agent goal.
- **L6** — History split into work units: ab992fc domain, 61c3b97 schema + data layer, aadf2cd auth boundary, 77cb92f Dot API (+ verifier regression probes), 3c56272 owner API + payments + drafts, bd8f7fc scenario + contract.
  - Assessment per slice: ab992fc and 61c3b97 medium/under_budget; aadf2cd high; 77cb92f medium/under_budget; 3c56272 high; bd8f7fc medium/under_budget. Medium slices were covered by the T1 independent verifier and the T2 tests.
  - RDD reviews (user granted both), each run on a detached worktree of its commit with base = its parent:
    - aadf2cd: lenses risk/resilience/reliability, lineage review-81f38b195528b402. Approved and acknowledged (authority burned).
    - 3c56272: lenses risk/reliability, lineage review-5c565e3e2f139ae5. Approved and acknowledged.
  - Non-blocking advisories (follow-ups):
    - `agent:global` login limit lets anyone lock Dot out (session.ts:35-40; same design as `panel:global`).
    - Guard turns DB errors into 503 without logging.
    - Login is not atomic: session delete/create/reset are separate.
    - Cache-control header not asserted in tests.
    - Duplicated middleware harness in tests.
    - Redeem race untested inside auth.test (it is covered by t1-regression).
    - Drafts allowed for simulated-paid orders.
    - Simulated sale billing status.
    - `payments/record.ts` lacks direct unit tests (it is covered by the scenario).
    - Drafts DELETE/POST response detail (autonomo-drafts.ts:106-109).
- **L7** — T3/T4/T5 UI writers launched in parallel (disjoint surfaces). They were interrupted by a usage limit before writing anything and were resumed.
- **L8** — T5 done (a16dc0e, medium/under_budget). Autónomo header button "Ventas de agentes"; draft blob v1 with AAD `aut-draft:v1`; drafts never reach `autonomo.invoices`/taxes (a test pins `quarterlyVat`/`quarterly130`). Gaps: `GET sales` lacks the goal (no €60 bar in Autónomo); drafts cannot be edited (delete and prepare again); the client type defaults to "Particular".
- **L9** — T4 done (567ef83, medium/under_budget, 2291 lines). `/dot` uses its own `DotLayout.astro` (a copy of Layout with noindex and no-referrer, because Layout has no head slot). Stable ids on every form; sending, accepting and delivering stay disabled while approval or payment is missing; no secrets in the URL or storage (only the existing theme preference). Activity-label tests were written after their helpers.
- **L10** — T3 done: cf37deb (client, hook, helpers; high → RDD granted, lenses risk/reliability, approved and acknowledged) and 84af238 (views + six-section switcher; medium/under_budget).
  - Switcher change: between 640 and 1024 px the icon and label are stacked.
  - Review advisories on the hook (effect identity, loading stuck) were fixed in bd31e8d.
- **L11** — T6 final verifier: no blockers, S1–S12 PASS, the full suite passes (52/420). The tsc sitemap error it saw is baseline (TS7006) and does not appear locally after `astro sync`.
  - Advisory 1 (Dot could read the owner's free-text payment note in activity) was fixed in 1633e97: a RED probe, then the note was removed from the summary. Its probes are committed as `owner-regression.test.ts`.
  - RDD review of 1633e97+bd31e8d: user granted, approved and acknowledged.
  - Remaining advisories (follow-ups):
    - A simulated payment blocks a later real payment on the same order (local testing only).
    - Commissions survive a full refund.
    - There are no rendering tests for SectionSwitcher/Dashboard.
    - The UI was not checked visually (no build or dev server allowed).
- **L12** — `.env.example` documents `AGENTS_OWNER_USER_ID`. Final: npm test 53 files / 426 tests, tsc 0. Nothing pushed. Next: user decisions on the follow-ups; visual check with `npm run dev`.
- **L13** (2026-12-17) — User: "si, revisalos uno por uno". The whole-branch RDD candidate (13734 lines, granted) failed with `lens_context_budget_exceeded`, and no authority was created. The seven medium slices were then each granted by the user and reviewed on a detached worktree against their parent: ab992fc, 61c3b97, 77cb92f, bd8f7fc, a16dc0e, 567ef83 and 84af238. All were approved and acknowledged (authority burned). 77cb92f and 567ef83 had reviewer transport failures (`invalid_request`); bound STATUS reoffered the same slots, and the relaunch succeeded.
  - Notable non-blocking advisories (follow-ups):
    - `quotes.ts:109-115`: a stale decision on an older revision may override a pending status.
    - Refunded orders count as pending income (`metrics.ts:26-33`).
    - Partial refund order status (`orders.ts:24`).
    - The per-IP rate limit trusts a spoofable `x-forwarded-for` (`api.ts:83-89`; same as site-session).
    - A send blocked by the SQL guard returns `version_conflict` (`quote-action.ts:136-137`).
    - The delivery/refund race error code.
    - The deliverables idempotent retry ignores a changed payload.
    - The admin QuotesView hardcodes the 100 € threshold instead of reading the setting.
    - /dot coerces empty delivery days and empty progress to 0.
    - /dot reloads can apply out of order.
    - `useAgentSales` load catch ignores a session change.
    - The drafts-taxes test is partly tautological.
    - The SectionSwitcher pill transition (`SectionSwitcher.tsx:47-58`).
- **L14** (2026-12-17) — User: "continua pero sin las revisiones". RDD was disabled for this clone (`gentle-ai review mode disable --scope clone`).
  - Four follow-ups were fixed test-first (RED: 7 failing tests → GREEN):
    - The approvals inbox shows the configured threshold (`approvalThresholdLabel`).
    - /dot rejects empty numeric fields instead of saving 0 (`parseWholeNumber`).
    - Refunded orders no longer count as pending income.
    - A new approval request on the same revision shows "pending" after "changes_requested". It is display only; every consumer compares against "approved".
  - Not changed: the per-IP rate limit trusting `x-forwarded-for`. The Astro Vercel adapter derives `clientAddress` from the same header (`@astrojs/internal-helpers/request.js getClientIpAddress`), and Vercel's docs only guarantee the overwrite when a proxy sits on top of Vercel. A code change here would not reduce exposure; the passphrase strength (≥16 chars, scrypt) and the global limit bound brute force.
  - npm test: 53 files / 432 tests; tsc 0.
