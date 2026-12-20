# Environment indicator (/admin, /dot, /api/agent/me)
Objective: server-sourced, always-visible environment identification for Gabriel and Vera (Dot), with server rules and guards. Branch: feat/stripe-checkout (local commits only; no build/push/merge). Delivery: exception-ok (local commits). Runner: `npm test` (Vitest, node) + `npx tsc --noEmit -p . --ignoreDeprecations 6.0`.

## Specs
- S1 Detection: single source `src/lib/server/environment.ts`; names production | preview | development | unknown; VERCEL_ENV + existing server checks; never hostname/URL params/localStorage/client cookies/import.meta.env.PROD alone; client and agent cannot change it; no new env vars; "El entorno desconocido debe resolverse de forma segura, bloqueando las operaciones comerciales sensibles sin alterar los datos existentes." Contradictory input resolves to unknown.
- S2 /admin indicator, visible in every section (Clientes, Contraseñas, Gastos, Súper, Autónomo, Agentes). States (verbatim):
  - PREVIEW: ámbar, matraz, "ENTORNO DE PRUEBAS" / "Operaciones de prueba. No utilizar clientes reales."
  - DEVELOPMENT: azul, terminal, "DESARROLLO LOCAL" / "Entorno local de desarrollo."
  - PRODUCTION: verde, verificación, "PRODUCCIÓN" / "Entorno de operaciones reales." (discreto y elegante)
  - UNKNOWN: rojo, advertencia, "ENTORNO NO VERIFICADO" / "Operaciones comerciales restringidas por seguridad."
  No huge banner.
- S3 /dot indicator in login, invitation, main header and every section via a common component; real accessible DOM text; `data-testid="environment-indicator"` and `data-environment="<name>"`.
- S4 GET /api/agent/me keeps its current shape and adds server-computed `environment` (example fields: name, label, isProduction, isSandbox, allowRealClients, allowRealPayments, allowExternalCommunications, allowCommercialOperations, requiresTestData). Distinguish runtime environment, agent permissions, Stripe configuration/availability, server-allowed operations. No positive flag for unimplemented/unconfigured capabilities. Preview keeps internal simulation of a full sale. No secrets.
- S5 Mission block "Entorno y reglas de operación", server-determined, not editable, independent of Gabriel's instructions; texts verbatim from L1 §5 for PREVIEW, PRODUCTION, UNKNOWN; DEVELOPMENT = same restrictions adapted to local. Also in the API. Dynamic goal/limit/permissions (no hardcoded 60 €/100 €).
- S6 Server protections: Preview/Development no real payments, no Stripe Live links; Production no test links for real orders; simulated payments never unlock real orders; test orders out of real metrics; "Unknown no permite operaciones comerciales sensibles"; economic permissions keep working; agent cannot modify its environment or restrictions; internal simulation (opportunities, quotes, acceptances, orders, payments, deliveries) not blocked in Preview. Document that ChatGPT/email/external tools are outside server control.
- S7 Identity/session separation per deployment documented; no sync between environments; no credential changes; document what depends on Vercel config (separate Turso per environment).
- S8 Visual: existing identity, lucide icons, light/dark, responsive, accessible; never provisional PRODUCTION before server confirmation.
- S9 Tests: production, preview, development, missing vars, unknown, contradictory, /api/agent/me, server restrictions, indicator in both panels, environment/permissions/Stripe coherence, client cannot change environment, Vera registration/auth, Stripe and WebAuthn preserved. Full suite + typecheck, no build.
- S10 Docs (docs/stripe-checkout.md): how it is determined, indicators, allowed operations, Vercel vars, registering Vera separately in Preview/Production, browser verification, server vs agent-side restrictions, permanent ChatGPT instructions for Vera.

## Tasks
- [x] T1 S1,S4,S5,S6 — environment profile + rules builder, /api/agent/me environment, unknown guard on agent writes, payment-link unknown guard, simulated payments follow sandboxOrders; tests. Route: inline (no Writer trigger: one dependent unit chain). Commit dc5162b. RED observed (20 new tests: 9 failing + 2 files missing modules), GREEN 20/20.
- [x] T2 S2,S3,S5,S8 — EnvironmentIndicator component, /admin and /dot integration via server props, Mission block; markup tests (react-dom/server, no DOM env). Route: inline. Commit ff1688f. RED not observed separately: component written before its tests (base would fail on missing module); 10/10 pass.
- [x] T3 S7,S10 — documentation + Vera ChatGPT prompt. Route: inline.
- [ ] T4 S1-S9 — independent verifier (Risk item 2). Route: delegated.

## Log
- L1 (2026-12-20, user, verbatim request): see the conversation of 2026-12-20, message beginning "Quiero implementar un sistema automático de identificación del entorno de ejecución en el proyecto Diseño Creativo, tanto en el panel de administración de Gabriel (/admin) como en el espacio de trabajo de Vera (/dot)." The verbatim texts used as specs are quoted in S2 and in the rules builder (src/lib/server/agents/operating-environment.ts).
- L2 Findings: simulated payments gate on `!import.meta.env.PROD` (blocked in Preview, contradicting S6); no explicit unknown guard; /admin and /dot are client:only islands without props; Astro 7 inlines VERCEL_ENV at build, so each deployment's environment is fixed by its build; no DOM test env (tests are .test.ts in node).
- L3 Decisions: contradictory `development` on a production build → unknown; unknown blocks agent writes except POST interventions and DELETE session (login/invitation stay public); generatePaymentLink also refuses in unknown; simulated payments follow `sandboxOrders` (now allowed in Preview, never in Production/unknown); `allowExternalCommunications` is a conduct policy (production only) since the server sends nothing; `allowRealPayments` needs Production + live_configured. Indicator value comes from the Astro page (server) as a prop; unknown is the fallback for any unexpected value.
- L4 Checks: full suite 623 tests, only the known intermittent 5 s timeout in auth.test.ts rate-limit test under parallel load (passes alone, 20/20); tsc 0. Shared-DB separation cannot be verified by code (documented, §9).

