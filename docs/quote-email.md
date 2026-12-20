# Envío de presupuestos por correo

**El correo real sigue desactivado.** En Preview y en desarrollo local se puede probar el proceso completo con datos ficticios. El servidor genera el PDF y lo adjunta a un mensaje que procesa el simulador local.

## Probarlo en Preview

1. En `/dot`, confirma que aparece «Entorno de pruebas». En Presupuestos, abre «Ver PDF» en un borrador de prueba y revisa el importe, la revisión y la marca de agua.
2. Si el encargo alcanza el límite de aprobación, contando sus ampliaciones vinculadas, solicita primero la aprobación de Gabriel.
3. Abre «Simular envío con PDF», usa `cliente@example.com` y escribe un mensaje breve. Pulsa «Simular envío» una sola vez.
4. Comprueba «Envío simulado» en ambos paneles y la entrada del servidor en Actividad. En Administración puedes desplegar los detalles del presupuesto y leer el mensaje. El destinatario no recibe nada.

«Registrar envío manual» sirve para dejar constancia de un contacto por otro canal. En pruebas, registra únicamente contactos ficticios.

## Comprobar la aprobación acumulada

En Administración → Agentes → Configuración, comprueba el nombre comercial de Vera y el límite de aprobación. Con un límite de 100 €, usa un encargo ficticio con un presupuesto de 89 € ya enviado.

Al crear la segunda oportunidad en `/dot`, elige el encargo original en «Es ampliación de» **antes de presupuestar**. Una ampliación de 15 € eleva el total a 104 €. El envío queda bloqueado hasta la aprobación de Gabriel. Un trabajo independiente del mismo cliente se evalúa por separado. Vincular una ampliación después de enviar el presupuesto no solicita aprobación retroactiva.

## Estados

Los dos paneles muestran el mismo estado (`src/lib/agents/quote-send-state.ts`), calculado con la revisión actual:

| Estado | Cuándo |
| --- | --- |
| Borrador | Borrador o con cambios solicitados que aún no se puede enviar (alcanza el límite de aprobación sin aprobar). |
| Pendiente de aprobación | Esperando la decisión de Gabriel. |
| Preparado para enviar | Aprobado, o por debajo del límite: se puede enviar. |
| Envío simulado | Enviado en Preview o en local: se guardó el intento y su PDF, pero no salió ningún correo. |
| Enviado mediante proveedor | El proveedor de correo confirmó el envío (solo producción, cuando esté configurado). |
| Error de envío | El último intento falló o se interrumpió. El panel indica si puede reintentarse o requiere revisión. |
| Registrado manualmente | El agente marcó el presupuesto como enviado por su cuenta (WhatsApp, su propio correo...). |

## Manual, simulado y proveedor

- **Registro manual** (`quote-action`, acción `send`): el agente declara que lo envió fuera del sistema. Actividad `quote.sent`, registrada por el agente.
- **Envío simulado**: actividad `quote.email_simulated`, verificada por el servidor, con el texto «Envío simulado: no se ha enviado ningún correo». El presupuesto pasa a enviado igual que con el registro manual, para que el flujo de Preview continúe.
- **Envío mediante proveedor**: actividad `quote.email_sent`. Un fallo deja `quote.email_failed` y el presupuesto no se marca como enviado.

Los tres comparten la misma transición: fecha de envío, el límite de aprobación acumulado por encargo (comprobado de forma atómica), la oportunidad pasa a contactada y se congela el documento de la revisión. El correo lleva exactamente ese documento.

## Duplicados y errores

- `POST /api/agent/quote-email` recibe `quoteId`, `expectedVersion`, `to`, `message` e `idempotencyKey` (UUID). Si el presupuesto cambió, vuelve a leerlo antes de intentar el envío. Repetir la misma clave devuelve el resultado original sin volver a enviar. Comprueba siempre `send.status`, incluso si la respuesta es HTTP 200.
- Una revisión ya enviada (simulado o proveedor) no se vuelve a enviar: responde `already_sent`. Para reenviar hay que modificar el presupuesto (nueva revisión).
- Cada intento se guarda como `sending` antes de llamar al proveedor y se cierra después. Si el servidor se cae en medio, ese intento cuenta como error reintentable pasados 10 minutos; antes de eso, otro intento responde `send_in_progress`.
- Un error recuperable permite reintentar con una clave nueva. Si el servidor devuelve `email_review_required`, pide a Gabriel que revise el intento. Todos los intentos quedan guardados en `agent_quote_sends`.

## Qué tiene que configurar Gabriel para activar el envío real

El proyecto no tiene un adaptador de correo real. Para habilitarlo en el futuro hacen falta estos pasos.

1. Elegir un proveedor de correo sin coste: el plan gratuito de un proveedor transaccional o el SMTP del propio buzón `vera-discreativo@dotmail.com`. Para enviar como ese remitente desde un proveedor externo, el dominio tiene que autorizarlo; si no se controla el dominio, la vía realista es el SMTP del buzón.
2. Añadir el adaptador en `src/lib/server/agents/quote-email.ts` (`PROVIDER_ADAPTERS`). Comprobar con el proveedor cómo resolver una respuesta perdida sin duplicar el envío antes de habilitar los reintentos reales.
3. Incorporar en el panel una acción separada para el envío real que requiera producción verificada e integración habilitada. La acción actual solo permite simular.
4. Con autorización expresa de Gabriel, definir en el servidor solo para Production `QUOTE_EMAIL_PROVIDER` (nombre del adaptador), `QUOTE_EMAIL_API_KEY` (credencial del proveedor) y `QUOTE_EMAIL_ENABLED=true`.

Las claves se escriben directamente en Vercel; nunca se comparten por chat ni se guardan en el repositorio. Preview nunca envía correos reales, aunque esas variables existan.
