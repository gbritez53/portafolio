# Enlaces de pago de Stripe en /admin

Objective: Gabriel can see, open and copy the Stripe links Vera generates, from /admin → Agentes → Pedidos; internal simulation is clearly separated from Stripe Sandbox; the origin of every payment is visible.
Branch: feat/stripe-checkout (local commits only: no build, push or merge). Delivery: exception-ok (single feature branch, user delivers). Runner: `npx vitest run` (node env, `src/**/*.test.ts`), `npx tsc --noEmit`.

## Specs

- **S1 Botones de Stripe.** "En /admin → Agentes → Pedidos, dentro del bloque correspondiente a Stripe Checkout de cada pedido, añade: - Abrir enlace de pago. - Copiar enlace de pago." "El botón de abrir debe utilizar una pestaña nueva con las protecciones de seguridad correspondientes." "El botón de copiar debe mostrar una confirmación visual temporal." "Ambos deben estar disponibles únicamente cuando exista un enlace válido, activo y pendiente de pago." "No deben generar una sesión nueva ni modificar el estado comercial del pedido por el simple hecho de abrir o copiar el enlace desde administración."
- **S2 Estados del enlace.** "Mostrar claramente: - Enlace generado. - Esperando pago. - Pago en procesamiento. - Pago confirmado. - Pago fallido. - Enlace caducado. - Enlace cancelado. - Reembolso parcial o completo. - Requiere revisión." "Reutiliza los estados existentes y evita duplicar lógica." "Cuando el enlace esté pagado, cancelado o caducado, conserva la información histórica, pero no permitas utilizarlo para iniciar otro pago."
- **S3 Simulación interna.** "Cambia el botón actual «Simular pago» por: «Simular cobro interno (sin Stripe)»". "Añade una explicación visible: «Esta acción registra un cobro ficticio directamente en el sistema. No procesa una tarjeta ni comprueba la integración con Stripe. Si existe un enlace de pago activo, se cancelará.»" "Si existe un enlace activo, muestra una advertencia explícita antes de confirmar la simulación." "En Preview, identifica claramente los botones de Stripe como operaciones de prueba." "En Production, mantén deshabilitada la simulación interna."
- **S4 Origen de los pagos.** "Quiero poder distinguir visualmente en Pedidos, Ventas y Actividad: - Stripe — Pago real. - Stripe Sandbox — Pago de prueba. - Simulación interna — Sin Stripe. - Cobro manual real." "Corrige los textos obsoletos que indican «solo pruebas locales», porque las simulaciones también están habilitadas en Preview." "Diferencia, cuando exista evidencia suficiente, los pagos confirmados mediante webhook de los sincronizados mediante una consulta manual a Stripe." "No inventes el origen de confirmación de los registros históricos cuando no pueda determinarse."
- **S5 Seguridad.** "Mantén las autorizaciones actuales del propietario. No expongas enlaces de pago mediante endpoints públicos. Valida las URL de Stripe antes de permitir su apertura. No expongas secretos ni información bancaria. No debilites las protecciones contra pagos duplicados. Mantén la separación entre Preview y Production. Conserva el historial y los registros existentes. No modifiques las reglas de aprobación económica. No modifiques el comportamiento actual de Vera salvo lo necesario para mantener la coherencia visual."
- **S6 Diseño.** "Respeta completamente la identidad visual existente. Utiliza componentes reutilizables, iconos coherentes, diseño responsive, modo claro y oscuro y los patrones actuales de feedback visual."
- **S7 Verificación.** "Añade tests de regresión para los nuevos comportamientos. Comprueba especialmente que abrir o copiar un enlace desde administración no genera nuevos pedidos, sesiones, cobros ni cambios de estado. Ejecuta la suite completa y el typecheck. Actualiza la documentación correspondiente. Realiza los commits locales siguiendo las convenciones del proyecto." "No hagas build, push ni merge. No modifiques las variables de Vercel. No contactes con Stripe ni modifiques las bases de datos reales."

Assumptions (marked): A1 "Enlace cancelado" becomes its own link state (`canceled`), also visible to Vera, instead of being folded into "caducado"; it allows a new link exactly as "caducado" did. A2 the confirmation channel is stored for new Stripe rows in the existing `agent_payments.confirmed_by` column (`stripe:webhook` / `stripe:sync`); historical rows keep `stripe` and show "no registrado". A3 the owner API returns a link URL only while it can be paid (same rule as Vera).

## Tasks

- [x] T1 S2 S4 S5 — server: `canceled` state, owner URL only while payable, payment origin + confirmation channel, origin of sales, obsolete texts. Route: inline (no writer reason). RED observed (13 failing + expired-URL leak), GREEN. Commit: 4e1076f
- [x] T2 S1 S3 S4 S6 — UI: open/copy actions, link states, internal simulation button and warning, origin badges in Pedidos, Ventas and Actividad (admin and /dot). Route: inline. Tests written after the components: RED not observed separately. Commit: e8d3032
- [x] T3 S7 — docs (`docs/stripe-checkout.md` §4, §5, §7, new §10). Route: inline. Commit: (this docs commit)
- [x] T4 S1–S7 — independent verifier (Risk items 2 and 3: owner link exposure, Vera link-state contract). Route: delegated verifier. Verdict: all PASS, no blockers. Commit: (closing commit)

## Log

- **L1 (2026-12-20, user request, verbatim):**

> Quiero implementar una mejora en la gestión de enlaces de pago de Stripe dentro del panel de administración de Diseño Creativo.
>
> Continúa trabajando en la rama feat/stripe-checkout.
>
> CONTEXTO
>
> Durante las pruebas de Vera en Preview detectamos que el agente puede generar y copiar enlaces de Stripe Checkout desde /dot, pero Gabriel no puede acceder directamente a esos enlaces desde /admin.
>
> Además, el botón «Simular pago» puede generar confusión, porque registra un cobro interno sin pasar por Stripe ni ejecutar el webhook.
>
> OBJETIVO
>
> Permitir que Gabriel pueda consultar, abrir y copiar los enlaces de pago generados por Vera desde su panel de administración.
>
> 1. BOTONES DE STRIPE
>
> En /admin → Agentes → Pedidos, dentro del bloque correspondiente a Stripe Checkout de cada pedido, añade:
>
> - Abrir enlace de pago.
> - Copiar enlace de pago.
>
> El botón de abrir debe utilizar una pestaña nueva con las protecciones de seguridad correspondientes.
>
> El botón de copiar debe mostrar una confirmación visual temporal.
>
> Ambos deben estar disponibles únicamente cuando exista un enlace válido, activo y pendiente de pago.
>
> No deben generar una sesión nueva ni modificar el estado comercial del pedido por el simple hecho de abrir o copiar el enlace desde administración.
>
> 2. ESTADOS DEL ENLACE
>
> Mostrar claramente:
>
> - Enlace generado.
> - Esperando pago.
> - Pago en procesamiento.
> - Pago confirmado.
> - Pago fallido.
> - Enlace caducado.
> - Enlace cancelado.
> - Reembolso parcial o completo.
> - Requiere revisión.
>
> Reutiliza los estados existentes y evita duplicar lógica.
>
> Cuando el enlace esté pagado, cancelado o caducado, conserva la información histórica, pero no permitas utilizarlo para iniciar otro pago.
>
> 3. DIFERENCIAR STRIPE SANDBOX DE LA SIMULACIÓN INTERNA
>
> Cambia el botón actual «Simular pago» por:
>
> «Simular cobro interno (sin Stripe)»
>
> Añade una explicación visible:
>
> «Esta acción registra un cobro ficticio directamente en el sistema. No procesa una tarjeta ni comprueba la integración con Stripe. Si existe un enlace de pago activo, se cancelará.»
>
> Si existe un enlace activo, muestra una advertencia explícita antes de confirmar la simulación.
>
> En Preview, identifica claramente los botones de Stripe como operaciones de prueba.
>
> En Production, mantén deshabilitada la simulación interna.
>
> 4. IDENTIFICAR EL ORIGEN DE LOS PAGOS
>
> Quiero poder distinguir visualmente en Pedidos, Ventas y Actividad:
>
> - Stripe — Pago real.
> - Stripe Sandbox — Pago de prueba.
> - Simulación interna — Sin Stripe.
> - Cobro manual real.
>
> Corrige los textos obsoletos que indican «solo pruebas locales», porque las simulaciones también están habilitadas en Preview.
>
> Diferencia, cuando exista evidencia suficiente, los pagos confirmados mediante webhook de los sincronizados mediante una consulta manual a Stripe.
>
> No inventes el origen de confirmación de los registros históricos cuando no pueda determinarse.
>
> 5. SEGURIDAD
>
> - Mantén las autorizaciones actuales del propietario.
> - No expongas enlaces de pago mediante endpoints públicos.
> - Valida las URL de Stripe antes de permitir su apertura.
> - No expongas secretos ni información bancaria.
> - No debilites las protecciones contra pagos duplicados.
> - Mantén la separación entre Preview y Production.
> - Conserva el historial y los registros existentes.
> - No modifiques las reglas de aprobación económica.
> - No modifiques el comportamiento actual de Vera salvo lo necesario para mantener la coherencia visual.
>
> 6. DISEÑO
>
> Respeta completamente la identidad visual existente.
>
> Utiliza componentes reutilizables, iconos coherentes, diseño responsive, modo claro y oscuro y los patrones actuales de feedback visual.
>
> 7. VERIFICACIÓN
>
> Añade tests de regresión para los nuevos comportamientos.
>
> Comprueba especialmente que abrir o copiar un enlace desde administración no genera nuevos pedidos, sesiones, cobros ni cambios de estado.
>
> Ejecuta la suite completa y el typecheck.
>
> Actualiza la documentación correspondiente.
>
> Realiza los commits locales siguiendo las convenciones del proyecto.
>
> No hagas build, push ni merge.
> No modifiques las variables de Vercel.
> No contactes con Stripe ni modifiques las bases de datos reales.
>
> Al finalizar, explícame los cambios realizados, las pruebas ejecutadas y cualquier limitación pendiente.

- **L2 (exploration):** the owner API already sends `url` for every link (`queries.ts` `loadOwnerOrders` overrides the payable-only rule); the server clears `url` when a link leaves `open`. `canceled` is folded into `expired` by `paymentLinkState`. Stripe Sandbox confirmations are stored as `provider = 'simulated'` with `stripe_test:` refs and log `payment.simulated` by actor `system`, the same action an owner internal simulation logs (actor `owner`), so activity origin is derivable from existing rows. All Stripe confirmations write `confirmed_by = 'stripe'` today; nothing reads that column. Only `webhook.ts` reaches `applySnapshot` from a webhook; every other caller reads the session from the Stripe API.
- **L3 (T1–T3 evidence):** focused tests 59/59 after T1; full suite 657/657 after T2; `npx tsc --noEmit --ignoreDeprecations 6.0` exit 0 (plain `npx tsc --noEmit` stops at TS5101 on the deprecated `baseUrl`, a pre-existing config warning). Updated existing expectations, all caused by requested changes: `confirmed_by` `stripe` → `stripe:webhook`/`stripe:sync`; the live-mode switch now shows `canceled`; the delivery evidence text no longer says «simulado (pruebas locales)»; label renames «Pago en procesamiento», «Reembolso completo».
- **L4 (T4 verifier):** S1–S7 PASS, no blockers. Full suite 657/657 in a scratch copy; base-vs-head HTTP differential over 25 scenarios differs only where S1–S7/A1–A3 explain it; reads leave the data hash and fake Stripe session count unchanged; non-owner and anonymous get 403; no secrets or raw `confirmed_by` in any response; duplicate-payment paths identical to base; approval code unchanged. S6 checked by code reading only (no browser). Advisories: (1) live evidence text lacked a full stop before the channel sentence — fixed in the closing commit; (2) Vera's activity now shows the origin and the channel sentence (explained by S4); (3) a test order with a historical real manual payment shows «Cobro manual real» inside the test sales list (existing D9 rule). Scratch removed by the parent.

