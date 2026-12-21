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
| Preview o desarrollo local (ver sección 9) | **De prueba** | Solo Stripe Sandbox (modo prueba) y la simulación interna; un cobro manual real se rechaza |
| Entorno no verificado (sección 9) | **Real** | Ninguno desde el agente: sus escrituras comerciales y los enlaces de pago se detienen |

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
| Pago asíncrono (SEPA) | Activa SEPA en el Dashboard (métodos de pago) y usa un IBAN de prueba de la documentación de Stripe. Verás *Pago en procesamiento* y, después, *Pago confirmado* o *Pago fallido*. |
| Devolución parcial | `stripe refunds create --payment-intent=pi_... --amount=1000`. Vera verá *Reembolso parcial*. |
| Devolución completa | Devuelve el resto, o todo desde el Dashboard. Vera verá *Reembolso completo*. |
| Cobro manual con enlace abierto | Como Gabriel, en **Agentes → Pedidos**, registra el cobro a mano. El enlace de Stripe se anula antes, y el cliente ya no puede pagarlo. El enlace queda como *Enlace cancelado*. |
| Simulación interna con enlace abierto | Como Gabriel, pulsa **Simular cobro interno (sin Stripe)**. El diálogo avisa de que el enlace activo se cancelará; al confirmar, el enlace queda como *Enlace cancelado* y el cobro como *Simulación interna — Sin Stripe*. |

`stripe trigger checkout.session.completed` crea sesiones que no son de ningún pedido. El webhook las acepta (`200`) y no toca ningún dato.

## 5. Comprobar que el panel registra el pago

Después del pago de prueba:

- **/dot → Pedidos**: el pedido (de prueba) muestra *Pago confirmado (modo prueba)* y la entrega queda habilitada. Un pedido real nunca se habilita con un pago de prueba.
- **Agentes → Pedidos** (Gabriel) muestra:
  - el enlace con su id de Checkout Session (`cs_test_...`) y su PaymentIntent (`pi_...`);
  - la comisión de Stripe y el importe neto;
  - mientras el enlace se pueda pagar, los botones **Abrir enlace de pago de prueba** y **Copiar enlace de pago de prueba** (ver sección 10);
  - el cobro como *Stripe Sandbox — Pago de prueba*, con *Confirmado por el webhook de Stripe* o *Sincronizado mediante una consulta a Stripe*.
- **Actividad**: aparecen *Enlace de pago generado* (Vera) y *Cobro de prueba · Stripe Sandbox — Pago de prueba*. El cobro de prueba lo registra el sistema, con origen Stripe, nunca Gabriel.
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
> - Si el encargo llega al límite de aprobación configurado (lo ves en **Misión**), el enlace solo se puede generar si Gabriel aprobó el presupuesto.
> - Pulsa **Copiar enlace de pago** y envíaselo al cliente por el canal habitual. El enlace caduca en unas 24 horas: indícale la fecha de caducidad que aparece en el pedido.
> - El pago solo está confirmado cuando el pedido muestre **Pago confirmado**. Que el cliente diga que ya pagó, o que haya visto la página de agradecimiento, no basta. Si tienes dudas, pulsa **Consultar estado del pago**.
> - Si el enlace caduca o el pago falla, pulsa **Regenerar enlace caducado** y envía el nuevo enlace. Si aparece **Enlace cancelado** (Gabriel registró el cobro o cambió el modo de Stripe), pulsa **Generar un enlace nuevo** solo si el pedido sigue pendiente de cobro.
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

## 9. Entornos: producción, pruebas y desarrollo

### Cómo se determina

El servidor decide el entorno con `currentEnvironment()` (`src/lib/server/environment.ts`). Usa `VERCEL_ENV`, que Vercel pone en cada despliegue, y el tipo de build. No mira el dominio, la URL, las cookies, `localStorage` ni nada que envíe el navegador o el agente, así que nadie puede cambiarlo desde fuera.

| `VERCEL_ENV` | Build | Entorno |
|---|---|---|
| `production` | producción | **Producción** |
| `preview` | cualquiera | **Pruebas** (Preview) |
| vacío o `development` | desarrollo (`astro dev`) | **Desarrollo local** |
| cualquier otro caso: vacío en un build de producción, `production` en desarrollo, `development` en un build de producción o un valor desconocido | — | **No verificado** |

Astro incrusta `VERCEL_ENV` al construir. Por eso cada despliegue tiene fijado el entorno de su build. Si alguna vez Vercel promociona un despliegue a Production sin volver a construirlo, revisa el indicador antes de operar.

### Qué significa cada indicador

El indicador aparece en el acceso al panel, en la cabecera de todas sus secciones, en el acceso e invitación de Vera y en la cabecera fija de `/dot`. Lleva texto real, además de `data-testid="environment-indicator"` y `data-environment="production|preview|development|unknown"`.

| Indicador | Qué permite |
|---|---|
| **PRODUCCIÓN** (verde, discreto) | Operaciones reales. Los enlaces de pago reales solo funcionan con una clave live configurada. Nunca se crean enlaces de prueba para pedidos reales. |
| **ENTORNO DE PRUEBAS** (ámbar) | Simulación completa con datos ficticios: oportunidades, presupuestos, aceptaciones, pedidos, pagos simulados, enlaces de Stripe Sandbox y entregas. Las claves live se rechazan y los pedidos son de prueba. |
| **DESARROLLO LOCAL** (azul) | Lo mismo que Pruebas, en tu ordenador. |
| **ENTORNO NO VERIFICADO** (rojo) | El agente solo puede consultar, pedir ayuda a Gabriel y cerrar sesión. Cualquier otra escritura y la generación de enlaces de pago responden 503 `environment_unverified`. No se modifica ningún dato. |

### Qué ve Vera

`GET /api/agent/me` mantiene sus campos y añade `environment`. Ejemplo en Preview, con Stripe en pruebas verificado:

```json
{
  "environment": {
    "name": "preview",
    "label": "Entorno de pruebas",
    "verified": true,
    "isProduction": false,
    "isSandbox": true,
    "requiresTestData": true,
    "allowRealClients": false,
    "allowExternalCommunications": false,
    "allowCommercialOperations": false,
    "allowTestOperations": true,
    "allowRealPayments": false,
    "stripe": { "state": "test_verified", "label": "Conexión verificada en pruebas", "mode": "test", "paymentLinksAvailable": true },
    "rules": { "title": "Entorno y reglas de operación", "intro": ["…"], "items": ["…"] },
    "serverScope": "El servidor aplica estas reglas solo dentro de Diseño Creativo. …"
  }
}
```

- Los campos `allow…` describen el entorno. Los permisos propios de Vera siguen en `permissions`.
- `allowRealPayments` solo es `true` en Production y con Stripe live configurado. Estar en Production no basta.
- `allowExternalCommunications` es una regla de conducta: el servidor no envía correos ni mensajes en ningún entorno.
- La sección **Misión** de `/dot` muestra el mismo bloque «Entorno y reglas de operación». No se puede editar ni desde el panel ni desde el navegador, y es independiente de las instrucciones que escribes tú. En Production incluye el límite de aprobación y el objetivo configurados.

### Qué impone el servidor y qué depende de Vera

El servidor impone, pase lo que pase en la interfaz:

- **Claves y modos de Stripe:**
  - Las claves live solo se usan en Production.
  - Un enlace de prueba nunca cobra un pedido real.
  - Un enlace live nunca cobra un pedido de prueba.
- **Pagos simulados y pedidos de prueba:**
  - Los pagos simulados solo existen en Pruebas y en Desarrollo.
  - Un pago simulado nunca desbloquea un pedido real (también lo bloquean triggers de la base de datos).
  - Los pedidos de prueba no cuentan en las métricas reales.
- **Límite de aprobación:** se sigue aplicando con el valor configurado.
- **Entorno no verificado:** detiene las escrituras comerciales del agente.
- **Entorno y reglas:** el agente no puede modificar ni su entorno ni sus reglas.

El servidor **no** puede controlar lo que Vera haga fuera de Diseño Creativo: desde ChatGPT, desde su correo o desde otros servicios. Ahí solo cuentan las instrucciones permanentes de más abajo.

### Separación entre Preview y Production

- **Separado por dominio:** las cookies de sesión del panel, de la bóveda y de Vera no llevan atributo `domain`. Una sesión de `discreativo.com` no sirve en el Preview, ni al revés. Las passkeys también van atadas a su dominio (sección 8).
- **Separado según la configuración de Vercel:**
  - invitaciones, usuarios, credenciales y sesiones guardadas
  - oportunidades, presupuestos, pedidos, pagos y entregas
  - actividad y métricas

  Todo esto vive en la base de datos de `TURSO_DATABASE_URL`. **Solo están separados si Production y Preview tienen bases de datos distintas** en Vercel. El código no puede comprobarlo, y que `VERCEL_ENV` sea distinto no lo garantiza.
- **Sin sincronización:** nada se copia ni se sincroniza entre entornos.

Revisa en Vercel → Settings → Environment Variables que, en **Preview**, estas variables tengan valores propios:

- `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN`
- `STRIPE_*`, en modo test
- `WEBAUTHN_*`
- `PUBLIC_SITE_URL`

No hace falta crear variables nuevas para el entorno: `VERCEL_ENV` la pone Vercel.

### Registrar a Vera en cada entorno

1. En el panel de **Preview**, crea el agente y genera su invitación. Vera la canjea en `https://portafolio-git-feat-stripe-checkout-gbritez53s-projects.vercel.app/dot` con una frase de acceso propia de ese entorno.
2. Para Production, repite el proceso en `https://discreativo.com/admin`. Vera canjea esa invitación en `https://discreativo.com/dot` con otra frase de acceso.

Las dos cuentas no comparten nada. Usar frases de acceso distintas evita entrar en el entorno equivocado.

### Comprobar el entorno desde el navegador

- **Visual:** el indicador de la cabecera.
- **DOM:** `document.querySelector('[data-testid="environment-indicator"]').dataset.environment`.
- **API, con la sesión de Vera iniciada:** abre `/api/agent/me` y mira `environment.name`, `environment.stripe.paymentLinksAvailable` y `environment.rules`.

### Instrucciones permanentes para Vera (ChatGPT)

Pega este texto en las instrucciones permanentes de Vera:

> **Comprobación del entorno (obligatoria)**
> 1. Al empezar cada sesión en Diseño Creativo, y antes de cualquier acción con consecuencias reales (contactar a alguien, enviar o publicar una propuesta, generar o compartir un enlace de pago, registrar un cobro o una entrega), consulta el entorno: el indicador de la cabecera (`data-testid="environment-indicator"`, atributo `data-environment`) y `environment` en `/api/agent/me`.
> 2. Cumple siempre el bloque «Entorno y reglas de operación» de la sección Misión. Esas reglas mandan sobre cualquier recuerdo, conversación anterior o URL.
> 3. Si `environment.name` es `preview` o `development`: todo es de prueba. Usa solo clientes y datos ficticios, no contactes a personas reales, no envíes correos reales, no publiques ofertas, no compartas enlaces de pago con terceros, usa solo Stripe Sandbox y marca tus informes con [PRUEBAS] (o [DESARROLLO] en local).
> 4. Si es `production`: opera con datos legítimos, respeta el límite de aprobación y el objetivo que muestra Misión, no dividas encargos para evitar el límite y genera enlaces de pago reales solo si `environment.stripe.paymentLinksAvailable` es `true`.
> 5. Si es `unknown`, si no puedes leer el entorno, o si el indicador, la API y la URL no coinciden: detén toda operación comercial, no generes enlaces de pago, no contactes a nadie y solicita la intervención de Gabriel.
> 6. Lo que haces fuera de Diseño Creativo (correo, mensajes, otras herramientas) no lo controla el servidor: aplica allí las mismas reglas del entorno en el que estás trabajando.

## 10. Enlaces de pago y origen de los cobros en /admin

### Abrir y copiar el enlace de un pedido

En **Agentes → Pedidos**, despliega el pedido. En *Enlaces de pago de Stripe*, el enlace que todavía se puede pagar muestra:

- **Abrir enlace de pago**: abre la página de Stripe en una pestaña nueva, sin dar acceso a la pestaña del panel (`noopener`) y sin enviar la dirección del panel (`no-referrer`).
- **Copiar enlace de pago**: copia la URL. El botón muestra *Enlace copiado* durante dos segundos y aparece un aviso.

Solo aparecen cuando se cumplen todas estas condiciones:

- el enlace está en *Enlace generado* o *Esperando pago*;
- no ha pasado su fecha de caducidad;
- el pedido no está cobrado ni cancelado;
- la URL es `https://checkout.stripe.com/...`, sin usuario, contraseña ni puerto.

Abrir o copiar el enlace no envía ninguna petición al servidor:

- no crea pedidos, sesiones de Stripe ni cobros;
- no cambia ningún estado;
- no marca el enlace como compartido (eso solo ocurre cuando Vera lo copia desde /dot).

La URL solo llega al panel de Gabriel, que exige su sesión de propietario. Además, el servidor solo la envía mientras el enlace se puede pagar.

En los enlaces de modo prueba, los botones dicen **… de prueba** y llevan la nota *Stripe Sandbox: operación de prueba, sin cobro real.*

### Estados del enlace

| Estado | Qué significa | ¿Se puede pagar? |
|---|---|---|
| Enlace generado | Creado; Vera aún no lo ha copiado | Sí |
| Esperando pago | Vera lo copió para enviarlo al cliente | Sí |
| Pago en procesamiento | El cliente pagó con un método asíncrono (SEPA) | No |
| Pago confirmado | Stripe confirmó el cobro | No |
| Pago fallido | Stripe no pudo cobrar | No: Vera genera otro |
| Enlace caducado | Pasó su fecha o Stripe lo cerró | No: Vera genera otro |
| Enlace cancelado | Se anuló al registrar un cobro manual o una simulación interna, o al cambiar el modo de Stripe | No: Vera genera otro si el pedido sigue pendiente |
| Reembolso parcial / Reembolso completo | Se devolvió parte o todo en Stripe | No |
| Requiere revisión de Gabriel | Algo no cuadra (importe, moneda, cobro duplicado…) | No |

Los enlaces cerrados se conservan con su sesión, su PaymentIntent, la comisión y las fechas, como historial. Llevan la nota *Enlace cerrado: se conserva como historial y no puede iniciar otro pago.*

### Simulación interna frente a Stripe Sandbox

- **Simular cobro interno (sin Stripe)** registra un cobro ficticio directamente en el sistema. No pasa por Stripe ni por el webhook, así que no prueba la integración. Solo está disponible en Preview y en local, sobre pedidos de prueba. En Production está desactivada: no aparece el botón y el servidor responde 403.
- Si el pedido tiene un enlace activo, el diálogo avisa antes de confirmar y el botón dice **Cancelar el enlace y simular el cobro**. El enlace se cancela antes de registrar el cobro.
- Para probar Stripe de verdad, usa **Stripe Sandbox**: Vera genera el enlace y tú lo abres desde el panel y pagas con una tarjeta de prueba (sección 4). El cobro se confirma por el webhook o por una consulta a Stripe.

### Origen de cada cobro

**Pedidos**, **Ventas** y **Actividad** (también la de /dot) muestran el origen:

| Origen | Cuándo | ¿Ingreso real? |
|---|---|---|
| Stripe — Pago real | Stripe en modo live | Sí |
| Stripe Sandbox — Pago de prueba | Stripe en modo prueba | No |
| Simulación interna — Sin Stripe | Botón de simulación interna | No |
| Cobro manual real | Gabriel registra un cobro recibido por otro medio | Sí |

En **Pedidos**, cada cobro indica además cómo se confirmó:

- *Confirmado por el webhook de Stripe*.
- *Sincronizado mediante una consulta a Stripe*: lo encontró el servidor al consultar Stripe, por ejemplo cuando Vera pulsa **Consultar estado del pago**, o al regenerar o anular un enlace.
- *Registrado por Gabriel*: cobros manuales y simulaciones internas.
- *Origen de la confirmación no registrado*: cobros de Stripe anteriores a este cambio. No se deduce ni se inventa.

La vía de confirmación se guarda en la columna existente `agent_payments.confirmed_by` (`stripe:webhook` o `stripe:sync`), sin migraciones. Las filas antiguas, con `stripe`, no se modifican.


## 11. Encargos, ampliaciones y límite de aprobación

Un **encargo** es una oportunidad principal más sus **ampliaciones**. Una ampliación es otra oportunidad marcada de forma explícita como parte de ese encargo.

- El límite de aprobación (100 € por defecto, en **Configuración → Objetivos y límites**) se calcula sumando los presupuestos vivos de todo el encargo: la principal y todas sus ampliaciones. Los presupuestos rechazados o cancelados no cuentan.
- Por debajo del límite, Vera decide y envía sola. Desde el límite acumulado, necesita tu aprobación antes de enviar o de registrar la aceptación.
- El servidor repite la comprobación en el mismo momento del envío y de la aceptación, con los vínculos vigentes en ese instante.

**Ejemplo (Nova Market).** El encargo original tiene un presupuesto enviado de 89 €. Después, el cliente pide unos banners por 15 €, y Vera registra la nueva oportunidad como ampliación del encargo original. El acumulado es 104 €, que supera los 100 €, así que el presupuesto de 15 € necesita tu aprobación antes de enviarse. Si los banners fueran un encargo independiente (sin vínculo), cada presupuesto contaría por separado.

Reglas del vínculo:

- **Nunca se agrupa por nombre de cliente.** Dos trabajos independientes del mismo cliente siguen separados.
- La principal tiene que ser del mismo agente. Si Vera indica una ampliación de otra ampliación, se guarda la principal: no hay cadenas ni ciclos. Una oportunidad que ya tiene ampliaciones no puede ser a su vez ampliación de otra.
- Vera puede marcar una oportunidad independiente como ampliación, al crearla o después (`parentOpportunityId` en `/api/agent/opportunities`). Solo tú puedes cambiar o quitar un vínculo (`PATCH /admin/api/user-vault/agents/opportunities`). Así, Vera no puede saltarse una aprobación separando una ampliación.
- Cada vínculo deja una línea en **Actividad**, por ejemplo «Registrada como ampliación de Nova Market · Tienda online» o «Encargo independiente (ya no es ampliación de …)».

**Eliminar oportunidades.** Tú (en **Agentes → Oportunidades**) y Vera (en /dot, solo las suyas) podéis borrar definitivamente una oportunidad que no interesa (`DELETE` en las mismas rutas, con `id` y `expectedVersion`). Solo se permite si no tiene presupuestos, pedidos ni ampliaciones; si los tiene, se responde 409 (`has_quotes` o `has_extensions`) y hay que marcarla como «Descartada». El borrado no se puede deshacer y deja una línea «Oportunidad eliminada» en **Actividad** con el cliente y el servicio. Como solo se borran oportunidades sin presupuestos, no cambia ningún límite de aprobación.

**Datos históricos.** La columna `agent_opportunities.parent_opportunity_id` es nueva y aditiva. Todas las oportunidades existentes quedan como encargos independientes, igual que antes, y no se modifica ninguna fila. Los vínculos de trabajos antiguos se pueden añadir más adelante de forma explícita, tú o Vera.

### Preferencias comerciales

En `agent_settings.commercial_prefs` (aditiva, `'{}'` = valores por defecto) se guardan:

| Campo | Por defecto | Uso |
|---|---|---|
| `launchStrategy` | vacío | Estrategia de lanzamiento (texto, hasta 2000 caracteres) |
| `pricingGuidelines` | vacío | Pautas de precios (texto, hasta 2000 caracteres) |
| `preferSmallQuickJobs` | sí | Priorizar trabajos pequeños y rápidos |
| `freePricingNoMinimum` | sí | Precio libre, sin mínimo |

- Solo tú las cambias: `PATCH /admin/api/user-vault/agents/settings` con `commercialPrefs`. Se pueden enviar cambios parciales, con el mismo control de versión que el resto de la configuración.
- **Actividad** solo registra «preferencias comerciales actualizadas», nunca los textos completos.
- Vera las lee en `/api/agent/me`, dentro de `mission.commercial`. En `mission.autonomy` recibe una explicación breve del límite por encargo, ampliaciones incluidas.
