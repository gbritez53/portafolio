# Presupuestos en PDF

Cada presupuesto de los agentes se puede ver o descargar en PDF desde `/admin` (propietario) y desde `/dot` (agente). El PDF se genera en el servidor con `pdf-lib`, sin servicios externos, a partir del presupuesto guardado en la base de datos.

## Qué se imprime

- Logotipo, título «Presupuesto», número, revisión y fecha (hora de Madrid).
- Emisor: nombre, correo de contacto, WhatsApp y web de `src/config/site.ts`, y el nombre comercial del agente que lo preparó (por ejemplo, Vera).
- Cliente.
- Conceptos: descripción, cantidad, precio unitario e importe.
- Subtotal y descuento (solo si hay descuento) y el total destacado.
- Alcance, plazo de entrega y revisiones incluidas.
- Condiciones de aceptación fijas: cómo aceptar, pago mediante el enlace que se facilita y aviso de que un cambio de alcance genera una nueva revisión.

## Qué no se imprime nunca

- Identificadores internos, estado, evidencias, respuesta del cliente, historial, oportunidad ni instrucciones de Gabriel.
- Datos fiscales (NIF, dirección): no están configurados y no se inventan.
- Desglose de IVA ni plazo de validez: no hay datos fiables para calcularlos.

## Un documento fijo por revisión

La tabla `agent_quote_documents` conserva la primera copia de cada revisión. Esa copia se crea al abrir el PDF, al registrar un envío manual o al preparar el adjunto de un [envío por correo](quote-email.md), lo que ocurra primero.

El envío manual y su copia se guardan en la misma operación. Para el correo, el servidor comprueba la versión y la aprobación antes de guardar el documento. Si el proveedor falla después, el documento se conserva para el reintento.

El PDF siempre se genera desde ese documento, así que un presupuesto enviado no cambia aunque después se edite: la edición crea una revisión nueva con su propio documento. Una revisión antigua que nunca se congeló responde 404; no se reconstruye con los datos actuales. El mismo documento produce siempre el mismo PDF.

## Marca de prueba

Fuera de Production verificada (Preview, desarrollo o entorno desconocido) cada página lleva la marca «DOCUMENTO DE PRUEBA — SIN VALIDEZ COMERCIAL». También la lleva un documento congelado fuera de Production aunque lo sirva Production.

## Endpoints y permisos

| Ruta | Quién | Notas |
| --- | --- | --- |
| `GET /admin/api/user-vault/agents/quote-pdf` | Solo el propietario (`AGENTS_OWNER_USER_ID`) | Cualquier presupuesto |
| `GET /api/agent/quote-pdf` | El agente con sesión | Solo sus propios presupuestos; uno ajeno responde 404 |

Parámetros: `id` (obligatorio), `revision` (opcional, por defecto la actual) y `download=1` para descargar en lugar de abrir. La respuesta es `application/pdf` con `Cache-Control: private, no-store` y nombre `presupuesto-<número>-r<revisión>.pdf`. Las URL se construyen con `quotePdfUrl` (`src/lib/agents/quote-pdf-url.ts`).
