# Stripe Checkout for agent orders (Vera / Dot)

Objective: Vera generates Stripe Checkout payment links from /dot; a verified webhook confirms payments automatically.
Branch `feat/stripe-checkout` (from main e8dbb1d). Delivery: local commits only, no push (user said "No hagas push"). Runner: Vitest (`npm test`), `npx tsc --noEmit -p . --ignoreDeprecations 6.0`. No build.
The full verbatim request is in `odd/tasks/stripe-checkout-request.md` (L1). Each spec quotes the request sections; that file is authoritative.

## Specs

- **S1 Links**: request §1. "Implementa Stripe Checkout mediante el SDK oficial de Stripe para Node.js." Each pending-payment order in /dot gets "Generar enlace de pago. Copiar enlace de pago. Consultar estado del pago. Regenerar enlace caducado." The Checkout Session has "Pago único. Moneda EUR. Importe dinámico en céntimos. Nombre descriptivo del servicio. Referencia del pedido. Metadata con identificadores internos mínimos. Página de éxito. Página de cancelación. URL de pago alojada por Stripe." It uses "price_data". "El importe final debe coincidir con el presupuesto aceptado." "No añadas impuestos adicionales al importe acordado."
- **S2 Business rules**: request §2, verbatim. A link only for "un pedido válido, aceptado, asignado al agente autenticado y pendiente de pago"; the amount comes "exclusivamente de la base de datos"; approval limits are respected; no links for cancelled, paid or refunded orders; one active session per order, reused while it is active; safe renewal of expired links; idempotency keys plus concurrency protection; manual payments are coordinated with Stripe sessions.
- **S3 Webhook**: request §3. `/api/webhooks/stripe` handles the 5 listed events and verifies Stripe-Signature over the raw body. There is an Origin exception "exclusivamente para el POST del webhook". Every check listed in §3 runs before a payment is confirmed. Repeated, concurrent and out-of-order events are handled, as are partial and full refunds.
- **S4 Data**: request §4. Reuse agent_payments and add the listed fields. Respect the existing uniqueness constraints. The origin is Stripe, never Gabriel. No card data is stored.
- **S5 Automatic panel update**: request §5. "Los pagos de prueba nunca deben incrementar los ingresos reales ni afectar los registros fiscales." No official invoices are created automatically.
- **S6 Vera UI**: request §6. The fields and the 9 visual states are listed verbatim there, along with the "nunca podrá" list.
- **S7 Admin**: request §7. Integration states: "Sin configurar. Configurado en pruebas. Conexión verificada en pruebas. Configurado en producción. Error de configuración." The payment reference and its economic data appear in Pedidos and Ventas.
- **S8 Public pages**: request §8, `/pago/exito` and `/pago/cancelado`. The success page distinguishes confirmed from pending. No private data is exposed.
- **S9 Env**: request §9. `STRIPE_SECRET_KEY= STRIPE_WEBHOOK_SECRET= STRIPE_MODE=test PUBLIC_SITE_URL=`. Keys are validated against the selected mode. No secrets reach the frontend or logs.
- **S10 Tests**: request §10 lists 16 cases. Vitest with a fake Stripe gateway. Plus an end-to-end guide for the Stripe Sandbox and Stripe CLI.
- **S12 Hardening before main** (2026-12-20, verbatim): "1. Impedir que un pago simulado pueda desbloquear la entrega de un pedido real, tanto en la lógica de negocio como en SQL. 2. Diferenciar explícitamente los entornos mediante VERCEL_ENV. Bloquear las claves live fuera de Production. 3. Mantener la posibilidad de probar Stripe en sandbox sin afectar pedidos reales ni ingresos. 4. Corregir /pago/exito para mostrar correctamente los pagos fallidos. 5. Eliminar únicamente la línea duplicada de PUBLIC_SITE_URL en .env.example, conservando la declaración original. 6. Añadir tests de regresión y ejecutar todos los tests y el typecheck." "No hagas build, push ni merge todavía."
- **S13 Test orders out of real figures** (2026-12-20, verbatim): "1. Excluye los pedidos de prueba de todos los indicadores comerciales reales, incluidos ingresos pendientes, encargos, ventas, margen y progreso del objetivo económico. 2. Impide registrar cobros manuales reales sobre pedidos de prueba, tanto en el servidor como en la base de datos. 3. Mantén visibles los pedidos y cobros de prueba, claramente identificados y separados de los reales. 4. Preserva los datos históricos sin modificar ni eliminar registros existentes. 5. Añade tests de regresión, ejecuta la suite completa y el typecheck. Actualiza la documentación." "Cuando termines, haz los commits en feat/stripe-checkout. No hagas build, push ni merge todavía."
- **S11 Constraints**: request §11, verbatim. Plus the standing Agentes constraints (`odd/tasks/agentes.md` S-security) and "Conserva las funcionalidades existentes".

## Decisions

- **D1 Test-mode payments reuse the simulated exclusion.** `agent_payments` has `CHECK (simulated = (provider='simulated'))`, and rebuilding that CHECK would be a destructive migration. A confirmed **test-mode** Stripe payment is therefore stored as `provider='simulated', simulated=1, provider_ref='stripe_test:<pi>'`. Every existing exclusion (metrics, sales, refund guard, `orderPaymentStatus`) keeps test money out of real income with no new code path. The true origin (Stripe, test mode, session, PaymentIntent) lives in `agent_checkout_sessions`. The UI labels those payments "Stripe (prueba)". **Live** payments are `provider='stripe', simulated=0`.
- **D2 New tables only, no ALTER.**
  - `agent_checkout_sessions`: one row per link attempt. A partial unique index allows one active row (`creating|open|processing`) per order.
  - `agent_stripe_events`: one row per event id, for dedupe.
  - `agent_integration_checks`: the last connection verification per integration and mode.
- **D3 Authority is the Stripe API, not the event payload.** Each checkout event, and Vera's "Consultar estado", re-fetches the session with the secret key and acts on its current state. This makes out-of-order events harmless. The success page only reads the local DB and never confirms.
- **D4 Concurrency.**
  - Generation first claims an active row through the partial index, then calls Stripe with the idempotency key `agent-checkout:<rowId>`. A stale `creating` row retries with the same key, and Stripe returns the same session.
  - The payment id equals the checkout row id, so a replay never creates a second row.
  - The one-confirmed-per-order index stops a double charge. A Stripe payment that lands after a manual one becomes `duplicate` (needs Gabriel). It is never auto-refunded.
- **D5 Manual-payment coordination.** Before Gabriel records a manual or simulated payment, open sessions for that order are expired in Stripe. A `processing` (async) session blocks a manual payment with 409.
- **D6 Modes.**
  - `STRIPE_MODE` defaults to `test`.
  - `live` requires an `sk_live_`/`rk_live_` key **and** Vercel Production (`VERCEL_ENV=production` plus a production build, see D9; before S12 it was `import.meta.env.PROD`); otherwise the integration reports a configuration error and refuses to create links. So nothing charges real money locally, and live is never enabled automatically.
  - Each key prefix must match its mode. The webhook secret must start with `whsec_`.
  - An event whose `livemode` differs from the mode is ignored (200, no state change).
- **D7 Vera's link states** come from the session row plus the payments.
  - "Enlace generado" means an open session not yet copied. "Esperando pago" means an open session that Vera copied (`shared_at`).
  - The extra state "Requiere revisión de Gabriel" covers a mismatch or a duplicate.
- **D8 No taxes on Checkout** (`automatic_tax` off). Tax treatment stays in Autónomo, as before. The Stripe fee is stored and shown, and subtracted from the margin of Stripe sales only.

- **D9 Real vs test orders (S12).** `agent_orders.sandbox` (additive `ALTER ... ADD COLUMN ... DEFAULT 0`, an exception to D2; existing orders become real, the safe side). It is set once at creation from the environment and is immutable (trigger). Orders are test orders only when `VERCEL_ENV` is `preview` or `development`, or when it is unset in a dev build (local). Live mode needs `VERCEL_ENV=production` **and** a production build. SQL triggers: a simulated payment cannot be inserted for a real order; a checkout link's mode must match the order (test link only for a test order, live link only for a real one); a real order cannot become `delivered` without real (non-simulated) payments covering it. Business logic mirrors each rule; for a real order, `orderPaymentStatus` ignores simulated payments.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T1 | S4 S9 S11 | inline | done (9+2 tests) | 279cca9 |
| T2 | S1 S2 S10 | inline | done (8+18 tests) | 24383c0 |
| T3 | S3 S5 S10 | inline | done (14 tests) | f8fca68 |
| T4 | S6 | delegated writer (parallel with T5, disjoint surfaces) | done (26 tests) | 988e6c0 |
| T5 | S7 | delegated writer (parallel with T4, disjoint surfaces) | done (17+7+1 tests) | 4e35930 |
| T6 | S8 S9 S10 | inline | done (3 tests) | 656b831 |
| T7 | all | delegated verifier (high risk: items 2, 4, 5) | done (2 blockers fixed, 5 regression tests) | 838abf6 |
| T8 | S12.1-3 S12.6 | inline | done (RED 13/14 observed; 14 new + 1 unit test; 7 tests adapted to VERCEL_ENV) | 53ae57c |
| T9 | S12.4-6 | inline | done (RED observed; 1 test) | 777f208 |
| T10 | S13.1 S13.3-5 | inline | done (RED observed; 2 tests) | 79d9d26 |
| T11 | S13.2 S13.4-5 | inline | done (RED observed; 3 tests) | 79d9d26 |

The tasks in order:
- **T1**: install the `stripe` SDK, add the config and mode validation, the gateway port (real adapter plus a fake for tests), and the new tables.
- **T2**: the checkout service (generate, reuse, regenerate, sync), the agent route `/api/agent/payment-links`, and the manual-payment coordination.
- **T3**: the webhook route, the middleware exemption, event processing and refunds.
- **T4**: the /dot Pedidos payment block, its states, and the intervention request.
- **T5**: the admin integration status and verification, plus the payment references and fees in Pedidos and Ventas.
- **T6**: the `/pago/exito` and `/pago/cancelado` pages, `.env.example`, and the Stripe Sandbox/CLI guide.
- **T7**: an independent verification of every spec.
- **T8**: test vs real orders (D9), `VERCEL_ENV` environment gate, SQL triggers, regression tests, docs.
- **T9**: `/pago/exito` failed state, remove the duplicated `.env.example` line, full suite and typecheck.
- **T10**: test orders out of every real indicator (pending income, jobs, sales, margin, goal), shown apart and labelled.
- **T11**: no real manual payment on a test order, in the server and in SQL (trigger on new inserts only; history untouched).

## API contract for the UI (T4/T5)

- Agent: `POST /api/agent/payment-links` with body `{ orderId, action: "generate" | "refresh" | "shared" }`.
  - On success it returns `{ order, checkout }`: 201 when a link was created, 200 otherwise.
  - On error it returns `{ error, code }`. The codes are `stripe_unavailable` 503, `not_found` 404, `no_link` 404, `order_cancelled`, `already_paid`, `order_refunded`, `invalid_amount`, `quote_not_accepted`, `approval_required`, `amount_mismatch`, `payment_processing`, `link_in_progress`, `link_canceled` and `no_open_link` (all 409), and `stripe_error` 502.
- `Order.checkout: AgentCheckout | null` is in every agent order payload (`GET /api/agent/orders`).
  - Fields: `{ id, status, state, livemode, amountCents, url, expiresAt, sharedAt, completedAt, createdAt, refundedCents }`.
  - `state` is a `PaymentLinkState`, with labels in `PAYMENT_LINK_STATE_LABELS`.
  - `url` is non-null only while the state is generated or awaiting_payment.
- `paymentLinkActions(state, order)` in `src/lib/agents/checkout.ts` returns `{ generate, copy, refresh }`.
- Intervention request: the existing `POST /api/agent/interventions` with `{ id, message, urgency?, entityType: "order", entityId }`.
- Owner: `OwnerOrder.checkouts: OwnerCheckout[]` adds `stripeSessionId`, `paymentIntentId`, `paymentId`, `feeCents`, `netCents` and `reviewReason`. `REVIEW_REASONS` lives in `src/lib/server/agents/payments/checkout.ts`; it is server-only, so the UI needs its own copy of the labels.
- `AgentPayment`: a Stripe payment has `provider` set to `stripe` (live), or to `simulated` with a `providerRef` starting with `stripe_test:` (test mode). `confirmedBy` is not exposed.

## Log

- **L1** (2026-12-19) The user's request, verbatim in `odd/tasks/stripe-checkout-request.md`.
- **L2** (2026-12-19) Progress on T1–T3:
  - Built inline, test-first. RED was observed for every new module before it was implemented.
  - Two bugs were found by the T2 tests and fixed: the current link used to be the latest row (it is now the active row when there is one), and a near-expiry link was being reused after it had been closed.
  - The guard tests over agent route names now allowlist only `payment-links.ts`, and they pin that it exposes POST only and rejects confirm, refund, approve and amount actions with 400.
  - npm test: 58 files, 483 tests. tsc: 0 errors.
- **L3** (2026-12-19) T4–T6 done:
  - T4 and T5 were written in parallel by two writers with disjoint edit surfaces. The parent checked each diff against its surface before committing.
  - Seam fix after T5: Ventas subtracted the real Stripe fees from its margin, but the overview metrics did not. `computeMetrics` now takes `stripeFees` (paid links of real payments only), so both margins agree; a test pins it.
  - T6 added `/pago/exito` (read-only; confirmed, pending or unknown), `/pago/cancelado`, the Stripe section in `.env.example`, `docs/stripe-checkout.md` (sandbox, CLI, production, instructions for Vera) and `local-agents.db*` in `.gitignore`.
  - npm test: 62 files, 537 tests. tsc: 0 errors.
- **L4** (2026-12-19) T7, the independent verifier:
  - Ran 16 probes plus baseline differentials of the middleware (18 paths × 6 methods × 3 Origin values) and of manual payments. Only `POST /api/webhooks/stripe` behaves differently from the baseline, and existing outputs only gain fields.
  - B1: a `charge.refunded` delivered before the payment was confirmed was lost. Fix: after a checkout event confirms a payment, it runs `syncRefunds`.
  - B2: after switching from test to live, orders with an open test link were locked (502 on generate, refresh and manual payment). Fix: a link from the other mode is closed locally without calling Stripe, and a session Stripe answers `not_found` for is treated as gone.
  - Recheck: all 16 probes pass. npm test: 62 files, 542 tests. tsc: 0 errors. The probes are committed as regression tests in `stripe-webhook.test.ts`.
  - Advisories, not fixed:
    - `/pago/exito` shows the pending text for failed sessions.
    - A test-mode payment unlocks delivery (D1).
    - A missing fee is filled in only by a refresh.
    - Pending refunds are skipped.
    - `PROD` is true on preview deploys.
    - An uncommitted user edit to `.env.example` was left untouched.
- **L5** (2026-12-20, user, verbatim): "Antes de integrar Stripe en main, quiero que corrijas lo siguiente: 1. Impedir que un pago simulado pueda desbloquear la entrega de un pedido real, tanto en la lógica de negocio como en SQL. 2. Diferenciar explícitamente los entornos mediante VERCEL_ENV. Bloquear las claves live fuera de Production. 3. Mantener la posibilidad de probar Stripe en sandbox sin afectar pedidos reales ni ingresos. 4. Corregir /pago/exito para mostrar correctamente los pagos fallidos. 5. Eliminar únicamente la línea duplicada de PUBLIC_SITE_URL en .env.example, conservando la declaración original. 6. Añadir tests de regresión y ejecutar todos los tests y el typecheck. No hagas build, push ni merge todavía. Entregame un resumen de los resultados." Added S12, D9, T8-T9.
  - T8/T9 evidence: npm test 63 files, 558 tests passed; tsc 0 errors. `.env.example` is back to its committed content plus the comment update (line 3 `PUBLIC_SITE_URL=` kept). `/pago/exito`: failed → "Pago no completado"; expired/canceled → generic copy. Independent verifier launched (risk items 1, 2, 5).
  - Verifier (S12): all 6 items PASS, no blockers. Upgrade path from the baseline schema checked (column added, 5 triggers, legacy simulated-paid order shows unpaid). Advisories, not fixed (pre-existing at baseline): A1 test orders count in pending income and job counts; A2 a manual payment on a test order counts as real income; A3 legacy orders paid with simulated/test money get stuck after the upgrade; A4 raw SQL (amount_cents=0 in the same UPDATE, INSERT of a delivered row) bypasses the delivery trigger, no app path does it; A5 Production with STRIPE_MODE=test creates no links, and a local `astro preview` is "unknown". Docs corrected so they no longer overstate A1/A2. Scratch and worktrees removed.
- **L6** (2026-12-20, user, verbatim): "Sí, corrige ambos puntos antes de integrar en main. 1. Excluye los pedidos de prueba de todos los indicadores comerciales reales, incluidos ingresos pendientes, encargos, ventas, margen y progreso del objetivo económico. 2. Impide registrar cobros manuales reales sobre pedidos de prueba, tanto en el servidor como en la base de datos. 3. Mantén visibles los pedidos y cobros de prueba, claramente identificados y separados de los reales. 4. Preserva los datos históricos sin modificar ni eliminar registros existentes. 5. Añade tests de regresión, ejecuta la suite completa y el typecheck. Actualiza la documentación. Cuando termines, haz los commits en feat/stripe-checkout. No hagas build, push ni merge todavía. Entrégame el resultado final." Added S13, T10-T11.
  - T10/T11 (79d9d26, one commit: the test adaptations serve both): computeMetrics drops test orders and their payments/expenses/quotes from every real figure (test money goes to `simulated`); sales put a test order's sale in the test section (`sandbox: true`); trigger `agent_payments_real_insert_needs_real_order` (+ update twin that ignores unchanged history) and `checkRealPayment` (409 `test_order`); UI badges *Pedido de prueba* in /dot, Pedidos and Ventas; SIMULATED_LABEL now says "Datos de prueba". Refunds of a historical real payment on a test order stay possible. An invoice-draft guard for test orders was tried and reverted: not requested, and it broke the Phase B scenario. 18 existing tests adapted (manual payments now need real orders: `inProduction`, `makeOrderReal` in test-helpers.ts; coordination tests run in live mode). npm test 63 files, 563 passed; tsc 0 errors. Independent verifier launched (S13).
  - Verifier (S13): all 5 items PASS, no blockers; upgrade from the baseline DB leaves every row identical (only the 2 triggers added); real-order behaviour identical to baseline. A1 fixed (badge in Autónomo → Ventas de agentes, section renamed *Ventas de prueba*). Advisories left: A2 quotes have no test flag (a sent quote that never becomes a test order still counts as a real quote sent); A3 the update trigger does not watch `status` (no app path stores pending real payments); A4 a paid test sale still allows a private invoice draft (Phase B behaviour); A5 raw SQL can insert a real refund on a test order (out of domain, stays out of real figures). Scratch removed.
- **L7** (2026-12-20, user, verbatim): "Todavía no integres en main. 1. Revisa la inconsistencia entre docs/stripe-checkout.md, que indica TURSO_AUTH_TOKEN vacío para SQLite local, y src/lib/turso.ts, que rechaza un token vacío. 2. Corrige esa inconsistencia sin debilitar la configuración de producción y verifica los cambios. 3. Haz push exclusivamente de feat/stripe-checkout a origin para generar el despliegue Preview en Vercel. 4. No hagas merge en main ni despliegues en Production. No modifiques las variables de entorno ni la base de datos de producción. 5. Indícame la URL de Preview y las variables necesarias para probar Stripe con una base de datos independiente. No ejecutes build local."
  - Confirmed: docs §0 said `TURSO_AUTH_TOKEN=` empty with `file:local-agents.db`; `src/lib/turso.ts` threw on an empty token. Fix (commit "fix(turso): ..."): `evaluateTursoConfig` (src/lib/turso-config.ts) — local `file:`/`:memory:` needs no token and is refused in Production; remote URLs still require the token everywhere. RED observed (module missing); 4 unit tests + 1 end-to-end test (temp file DB, empty token, schema created). npm test: 568 passed on a clean run; intermittent 5 s timeouts in CPU-bound hashing tests (auth.test.ts rate limit, panel-password.test.ts) under full parallel load, passing in isolation, unrelated to the change. tsc 0 errors.
  - Pushed only feat/stripe-checkout. Vercel status success. Branch Preview URL: https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app (Vercel Authentication on: 302 to SSO). No DB-touching page is prerendered, so the build opened no database; the first SSR request will run the additive schema setup against whatever TURSO_DATABASE_URL Preview has.
