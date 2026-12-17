# Clientes por usuario

Objective: each vault user only sees and manages their own clients; Clientes no longer shows everything right after the panel password.
Branch: `feat/clientes-por-usuario` (from origin/main a129f02) · Delivery: single-pr · Tests: `npm test` (vitest, src/**/*.test.ts).

## Specs

- **S1** — "quiero que la parte de clientes este mejor dentro de cada usuario, cada uno que maneje sus clientes sin que se vea todo apenas entrar al /admin". Clientes sits behind the user vault (`VaultGate`), like Gastos.
- **S2** — Visibility: "Privado real" — "Clientes pasa a pedir la bóveda como Gastos. El servidor solo devuelve los clientes donde sos responsable (o compartidos con vos). Los demás no llegan ni al navegador."
- **S3** — Link vault user ↔ team member: "Elegirlo una vez" — "La primera vez que alguien abre Clientes con la bóveda desbloqueada, elige '¿Quién sos?' entre los miembros del equipo. Se guarda en una columna nueva y después ya no se puede cambiar desde el panel. No toca los clientes existentes."
- **S4** — Unassigned clients: "Nadie los ve".
- **S5** — (assumption, required by S2) `subscriptions`, `payments` and `client-logo` enforce the same ownership; a client the user does not own answers 404, as if it did not exist.
- **S7** — "cuando entro a mi boveda, ya me pregunta quien soy del equipo asi que luego no me tiene que volver a preguntar". The team member question moves to the vault unlock (any section, "Solo el equipo": mandatory, once); Clientes no longer asks.
- **S8** — "las fotos deverian verse apenas entrar al /admin para seleccionar usuario". The vault user picker shows each linked user's team photo.
- **S6** — (assumption, required by S4) a new client always includes its creator as owner; saving a client with no owners is rejected (it would become invisible). Handing a client to someone else is allowed: it leaves the editor's list.

## Tasks

| ID | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 | S2, S3, S4, S5 | inline | done (RED: module missing → GREEN 6/6) | 33e0fe4 |
| T2 | S2, S3, S5, S6 | inline | done (endpoint tests 12/12) | 33e0fe4 |
| T3 | S1, S3, S6 | inline | done (tsc 0 errors) | b0a43f3 |
| T4 | S7, S8 | inline | done (RED users GET teamMember → GREEN) | d9d2ade |

- T1: `vault_users.team_member` column (unique) + `src/lib/server/client-access.ts` ownership helpers, tested against in-memory libsql.
- T2: client endpoints move under `/admin/api/user-vault/` (middleware already enforces the vault session) with ownership checks; new `user-vault/team-member` endpoint.
- T3: ClientsPage behind `VaultGate`, "¿Quién sos?" picker, form keeps at least one owner.

Route evidence: backend and UI are one dependent behavior (UI needs the new endpoints), so no parallel-writer reason; inline. Risk: item 2 (permissions/guards) → independent verifier at the end.

## Log

- **L1** (2026-12-17) — "hola Claude quiero que la parte de clientes este mejor dentro de cada usuario, cada uno que maneje sus clientes sin que se vea todo apenas entrar al /admin"
- **L2** (2026-12-17) — Answers: Visibilidad = "Privado real (Recommended)"; Vínculo = "Elegirlo una vez (Recommended)"; Sin asignar = "Nadie los ve".
- **L3** — Mapping: clients are shared today (panel password only); `owners` holds `site.team` ids; `vault_users` has no link to them; `subscriptions`/`payments`/`client-logo` accept any id. `useVaultFinances` also reads `getClients` (already tolerates failure).
- **L4** — T1–T3 implemented. `npm test`: 33 files, 217 tests pass. `tsc --noEmit --ignoreDeprecations 6.0`: 0 errors (the baseUrl deprecation is pre-existing config). No stale `/api/clients|subscriptions|payments|client-logo` references. Next: independent verifier (Risk item 2), then RDD assess.
- **L5** — Independent verifier: S1–S6 pass, no blockers (10 probes: concurrent claim, bad input, no re-link, 10 foreign mutations with identical DB snapshot, unlinked user 409 everywhere, service cannot move client, owner regression). Probes committed as `src/lib/server/client-ownership-probes.test.ts`. Advisory 1 fixed: Clientes saves/deletes now forward errors to `handleSessionError` (a 401 locks the vault). Open advisories: Finances keeps its own vault `teamMemberId` separate from `vault_users.team_member`; edit/delete check-then-write race needs two people within milliseconds; duplicate-id 503 is pre-existing. Suite: 34 files, 225 tests; tsc 0 errors.
- **L6** — RDD: assessed high (payments path); user chose "Revisar este cambio" (granted). Lenses risk + reliability over a129f02..1adb9d6 → approved and acknowledged (lineage review-c30cac72f0917d50). Non-blocking follow-ups: R1-001 team-member link is self-asserted first-come (by design per S3; recovery needs a manual DB edit); R1-002 / R3-put-race: DELETE and service/payment writes do not repeat the ownership predicate, and PUT does not check rowsAffected (a millisecond-level hand-off race can report success without writing); R3: TeamMemberGate/useClients UI flow has no tests; probe name 'maps a raw unique-index violation to taken' overclaims. Feature closed; push/PR are the user's decision.
- **L7** (2026-12-17) — "cuando entro a mi boveda, ya me pregunta quien soy del equipo asi que luego no me tiene que volver a preguntar, y las fotos deverian verse apenas entrar al /admin para seleccionar usuario". Answer: Usuarios = "Solo el equipo". Plan: users GET returns `teamMember`; picker shows photos; VaultGate asks once after unlock using shared `useUserVault` state; Clientes drops its own gate.
- **L8** — T4: users GET returns `teamMember` (test RED→GREEN); `useUserVault` derives `teamMember`/`takenTeamMembers` from that list and exposes `claimTeamMember`; `VaultGate` shows `TeamMemberPicker` right after unlock when it is null (all sections); `UserPicker` shows team photos; Clientes dropped its own gate. Suite 34 files, 226 tests. `tsc` reports 2 errors in untouched files (`BeforeAfter.tsx`, `sitemap.xml.ts`) caused by an external `pnpm` run at 12:59 (new `pnpm-lock.yaml`, `packageManager` in package.json, re-linked node_modules); those files are left out of the commits.
- **L9** — RDD assess on 2717266..d9d2ade (untracked `pnpm-lock.yaml` excluded, not ours): risk medium, review_due false (under_budget), pending in the slice. Risk line: none (additive `teamMember` field; VaultGate change was requested for every section).
