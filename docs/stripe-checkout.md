# Stripe Checkout para los encargos de Vera: guía de prueba y paso a producción

Vera (agente técnico `dot`) genera desde `/dot` enlaces de pago de Stripe Checkout para sus pedidos. Gabriel no crea productos ni enlaces a mano. Stripe confirma el cobro mediante un webhook firmado, y el panel se actualiza solo.

Esta guía sirve para probar todo el flujo en local con un sandbox de Stripe y la Stripe CLI, sin dinero real, y después pasar a producción.

## 0. Antes de empezar: una base de datos local

Las pruebas escriben pedidos, enlaces y cobros. **No las hagas contra la base de datos de producción.** En tu `.env` local, apunta Turso a un archivo:

```bash
TURSO_DATABASE_URL=file:local-agents.db
TURSO_AUTH_TOKEN=
```

El token puede quedar vacío porque un archivo local no tiene servidor contra el que autenticarse. Una base remota (`libsql://...`) sigue exigiendo `TURSO_AUTH_TOKEN`, y en Production solo se acepta una base remota.

Las tablas se crean solas al arrancar. Para empezar de cero, borra el archivo `local-agents.db`.

## 1. Obtener las claves de prueba

1. Entra en el Dashboard de Stripe y abre un **sandbox**, o activa el modo de prueba.
2. Ve a **Desarrolladores → Claves de API**.
3. Copia la **clave secreta** de prueba, que empieza por `sk_test_`.
   - También vale una clave restringida `rk_test_`. Si la usas, dale permiso de escritura en *Checkout Sessions* y de lectura en *PaymentIntents*, *Charges* y *Refunds*.
   - El botón **Verificar conexión** del panel te dirá si le falta algún permiso.
4. La clave publicable (`pk_test_`) **no se usa**: todo ocurre en el servidor.

No pegues las claves en el chat ni en ningún archivo del repositorio. Solo van en `.env` (local) o en las variables de entorno de Vercel.

## 2. Dónde introducirlas

En tu `.env` local, que no se sube al repositorio:

```bash
PUBLIC_SITE_URL=http://localhost:4321
STRIPE_MODE=test
STRIPE_SECRET_KEY=sk_test_...        # la del paso 1
STRIPE_WEBHOOK_SECRET=whsec_...      # la del paso 3
```

El servidor comprueba la configuración en cada petición:

- La clave tiene que coincidir con el modo: `sk_test_`/`rk_test_` con `test`, y `sk_live_`/`rk_live_` con `live`.
- Las claves live **solo funcionan en el entorno Production de Vercel** (`VERCEL_ENV=production`, que Vercel pone solo). En local y en los despliegues Preview se rechazan, para que nunca se cobre dinero real fuera de producción.

### Pedidos reales y pedidos de prueba

Cada pedido queda marcado al crearse, según el entorno, y la marca no cambia nunca:

| Dónde se crea el pedido | Tipo | Qué cobros admite |
|---|---|---|
| Production (`VERCEL_ENV=production`) | **Real** | Stripe live y cobros manuales |
| Preview, `VERCEL_ENV=development` o local | **De prueba** | Solo Stripe en modo prueba y pagos simulados; un cobro manual real se rechaza |

- Un pago simulado o de prueba **nunca** desbloquea la entrega de un pedido real, y un pedido de prueba **nunca** admite un cobro manual real. Lo impiden las reglas del servidor y también la base de datos (triggers), aunque fallara el código.
- Un pedido de prueba queda fuera de **todos** los indicadores reales: ingresos cobrados y pendientes, encargos en curso y entregados, presupuestos enviados y ventas cerradas, ventas, margen y progreso del objetivo. Sus cobros aparecen aparte, como datos de prueba.
- Los pedidos y cobros de prueba siguen visibles: llevan la etiqueta *Pedido de prueba* en /dot, en **Agentes → Pedidos**, en **Agentes → Ventas** y en **Autónomo → Ventas de agentes** (apartado *Ventas de prueba*).
- Los datos históricos no se modifican: si un pedido de prueba ya tenía un cobro manual de antes de esta regla, la fila se conserva tal cual, cuenta como dato de prueba y se puede seguir devolviendo.
- Por eso las pruebas con el sandbox de Stripe se hacen en local o en un despliegue Preview: los pedidos que se crean allí son de prueba y no tocan pedidos reales ni indicadores reales. Aun así, es preferible una base local (`TURSO_DATABASE_URL=file:local-agents.db`) para no mezclar datos de prueba con los de producción.
- En Production con `STRIPE_MODE=test`, Vera no puede generar enlaces para los pedidos reales: el panel responde que los enlaces de prueba solo sirven para pedidos de prueba.
- Si falta algo, **Agentes → Configuración → Integraciones** lo marca como *Error de configuración* y nombra la variable, nunca su valor.

## 3. Configurar el webhook en local (Stripe CLI)

1. Instala la CLI y vincúlala con tu cuenta:
   ```bash
   brew install stripe/stripe-cli/stripe
   stripe login
   ```
2. Arranca el panel con `npm run dev`. Queda en `http://localhost:4321`.
3. En otra terminal, reenvía a tu servidor los eventos que procesa la integración:
   ```bash
   stripe listen --forward-to localhost:4321/api/webhooks/stripe \
     --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded
   ```
4. La CLI muestra un secreto `whsec_...`. Ponlo en `STRIPE_WEBHOOK_SECRET` y reinicia `npm run dev`.
5. En **Agentes → Configuración → Integraciones**, Stripe debe aparecer como *Configurado en pruebas*. Pulsa **Verificar conexión** y debe pasar a *Conexión verificada en pruebas*.

## 4. Simular una compra completa

1. En `/dot`, como Vera, crea una oportunidad y un presupuesto, y envíalo.
   - Si alcanza el límite de aprobación (100 € por defecto), primero solicita la aprobación y apruébalo como Gabriel en **Agentes → Presupuestos**.
2. Marca el presupuesto como aceptado y crea el pedido.
3. En **Pedidos**, pulsa **Generar enlace de pago**. Aparece el enlace y su fecha de caducidad, con el estado *Enlace generado (modo prueba)*.
4. Pulsa **Copiar enlace de pago**. El estado pasa a *Esperando pago*.
5. Abre el enlace en otra ventana. Es la página de pago alojada por Stripe. Paga con la tarjeta de prueba `4242 4242 4242 4242`, cualquier fecha futura y cualquier CVC.
6. Stripe te lleva a `/pago/exito`.
   - Si el webhook ya ha llegado, la página dice *Pago confirmado*.
   - Si no, dice *Pago en confirmación*.
   - La página nunca confirma nada por sí misma.
7. En la terminal de `stripe listen` verás `checkout.session.completed` respondido con `200`.

Otros casos que puedes probar:

| Caso | Cómo |
|------|------|
| Tarjeta rechazada | `4000 0000 0000 0002`: Stripe no completa la sesión y el enlace sigue abierto. |
| Abandono | En la página de Stripe pulsa volver: llegas a `/pago/cancelado` sin cargo. |
| Enlace caducado | `stripe checkout sessions expire cs_test_...`. Vera verá *Enlace caducado* y podrá pulsar **Regenerar enlace caducado**. |
| Pago asíncrono (SEPA) | Activa SEPA en el Dashboard (métodos de pago) y usa un IBAN de prueba de la documentación de Stripe. Verás *Procesando pago* y, después, *Pago confirmado* o *Pago fallido*. |
| Devolución parcial | `stripe refunds create --payment-intent=pi_... --amount=1000`. Vera verá *Reembolso parcial*. |
| Devolución completa | Devuelve el resto, o todo desde el Dashboard. Vera verá *Reembolsado*. |
| Cobro manual con enlace abierto | Como Gabriel, en **Agentes → Pedidos**, registra el cobro a mano. El enlace de Stripe se anula antes, y el cliente ya no puede pagarlo. |

`stripe trigger checkout.session.completed` crea sesiones que no son de ningún pedido. El webhook las acepta (`200`) y no toca ningún dato.

## 5. Comprobar que el panel registra el pago

Después del pago de prueba:

- **/dot → Pedidos**: el pedido (de prueba) muestra *Pago confirmado (modo prueba)* y la entrega queda habilitada. Un pedido real nunca se habilita con un pago de prueba.
- **Agentes → Pedidos** (Gabriel) muestra:
  - el enlace con su id de Checkout Session (`cs_test_...`) y su PaymentIntent (`pi_...`);
  - la comisión de Stripe y el importe neto;
  - el cobro como *Stripe (prueba)*.
- **Actividad**: aparecen *Enlace de pago generado* (Vera) y *Cobro de prueba con Stripe*. El cobro de prueba lo registra el sistema, con origen Stripe, nunca Gabriel.
- **Métricas y progreso hacia los 60 €**: **no cambian**, porque un pedido de prueba y sus pagos nunca cuentan en los indicadores reales (tampoco en encargos ni en ingresos pendientes).
- **Autónomo → Ventas de agentes**: la venta aparece en el apartado de pruebas, no en el real, y no se crea ninguna factura.

Con un pago en modo live (producción), el mismo flujo sí suma a los ingresos reales, al progreso y a Ventas de agentes como venta real. La factura oficial sigue siendo una decisión de Gabriel desde Autónomo.

## 6. Pasar a producción

Hazlo solo cuando el flujo de prueba funcione de principio a fin.

1. En el Dashboard de Stripe, en **modo live**:
   - Copia la clave secreta live (`sk_live_...`), o crea una restringida con los permisos del paso 1.
   - En **Desarrolladores → Webhooks → Añadir endpoint**, pon `https://<tu dominio>/api/webhooks/stripe` y selecciona estos eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` y `charge.refunded`.
   - Copia su secreto de firma (`whsec_...`).
2. En Vercel → Proyecto → Settings → Environment Variables, entorno **Production**:
   - `STRIPE_SECRET_KEY` = la clave live
   - `STRIPE_WEBHOOK_SECRET` = el secreto del endpoint live
   - `STRIPE_MODE` = `live`
   - `PUBLIC_SITE_URL` = `https://<tu dominio>`, con https y sin barra final
3. Vuelve a desplegar para que las variables nuevas se apliquen.
4. En **Agentes → Configuración → Integraciones** debe aparecer *Configurado en producción*. Si pone *Error de configuración* con el mensaje de `VERCEL_ENV`, las claves live están en un entorno que no es Production. Pulsa **Verificar conexión**.
5. Haz una compra real pequeña con tu propia tarjeta y devuélvela después desde Stripe. Así compruebas el cobro, la devolución y el panel.

Notas:

- Nada pasa a live por sí solo: hace falta `STRIPE_MODE=live` **y** una clave live **y** el entorno Production de Vercel (`VERCEL_ENV=production`). No pongas las claves live en Preview ni en Development: allí se rechazan.
- Los pedidos creados antes de este cambio cuentan como reales.
- Los eventos de un modo nunca afectan al otro. Un evento de prueba que llegue al endpoint live se ignora.
- Si Gabriel registra un cobro manual mientras Stripe procesa un pago asíncrono, el panel lo bloquea. Si aun así llegan dos cobros, el segundo queda como *Requiere revisión de Gabriel*: devuélvelo desde Stripe.
- Stripe reintenta los webhooks que fallan, y el servidor no procesa dos veces el mismo evento.

## 7. Instrucciones para Vera

Puedes darle a Vera este texto:

> **Cobros con enlace de pago (Stripe)**
> - Cuando un cliente acepte un presupuesto y hayas creado el pedido, ve a **Pedidos** y pulsa **Generar enlace de pago**. El importe es el del presupuesto aceptado; no puedes cambiarlo.
> - Si el encargo llega a 100 € o más, el enlace solo se puede generar si Gabriel aprobó el presupuesto.
> - Pulsa **Copiar enlace de pago** y envíaselo al cliente por el canal habitual. El enlace caduca en unas 24 horas: indícale la fecha de caducidad que aparece en el pedido.
> - El pago solo está confirmado cuando el pedido muestre **Pago confirmado**. Que el cliente diga que ya pagó, o que haya visto la página de agradecimiento, no basta. Si tienes dudas, pulsa **Consultar estado del pago**.
> - Si el enlace caduca o el pago falla, pulsa **Regenerar enlace caducado** y envía el nuevo enlace.
> - Entrega el trabajo solo cuando el pago esté confirmado. El panel no te dejará registrar la entrega antes.
> - No puedes confirmar pagos, hacer devoluciones ni cambiar importes. Si un cliente pide una devolución, si ves **Requiere revisión de Gabriel** o si algo no cuadra, pulsa **Solicitar intervención de Gabriel** y explica el caso.
> - Nunca pidas al cliente datos de tarjeta ni pagos fuera del enlace de Stripe.

## 8. Passkeys en el Preview

El panel usa passkeys, y una passkey queda atada al dominio donde se creó. En el entorno **Preview** de Vercel, configura:

```bash
WEBAUTHN_RP_ID=portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app
WEBAUTHN_ORIGINS=https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app
```

- Abre el panel siempre desde esa URL estable de la rama. Las URL de cada despliegue (`portafolio-<hash>-…vercel.app`) se rechazan antes de pedir la passkey con el mensaje «Esta dirección no está autorizada para usar passkeys. Abre el panel desde la URL configurada en WEBAUTHN_ORIGINS.»
- Astro incrusta estas variables en el build. Después de cambiarlas, vuelve a desplegar.
- Las passkeys del Preview no sirven en Production, ni al revés: cada entorno tiene sus usuarios en su propia base de datos.

**Diagnóstico.** En Preview y en local, cuando una passkey falla, el mensaje añade un bloque `[diagnóstico: etapa=…, error=…, código=…, rpId=…, host=…]` y la consola del navegador muestra `[passkey]` con los mismos datos. En Production solo aparece el mensaje. El diagnóstico nunca incluye el challenge, el código de recuperación, la salida PRF ni ninguna clave.

| `error` | Qué significa |
|---|---|
| `SecurityError` o `RpIdMismatch` | El RP ID no corresponde al dominio de la página. |
| `NotAllowedError` | Se canceló, se agotó el tiempo o el navegador no permitió la operación. |
| `InvalidStateError` | Esa passkey ya existe en el autenticador. |
| `NotSupportedError` o `ConstraintError` | El autenticador no admite la verificación de usuario o el algoritmo pedido. |
| `UnknownError` | El autenticador falló al crear o usar la passkey. |
| `AbortError` | La operación se interrumpió antes de terminar. |
| `TypeError` | Las opciones recibidas no son válidas. |
| `WebAuthnUnavailable` | El navegador no ofrece WebAuthn en esta página. |

`etapa=registration` indica que falló la creación de la passkey. `etapa=prf` indica que la passkey se creó, pero falló la segunda confirmación que lee su clave de cifrado (PRF). `etapa=authentication` indica un fallo al desbloquear.

