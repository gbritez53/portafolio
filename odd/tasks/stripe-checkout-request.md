# Stripe Checkout — the user's request (verbatim, 2026-12-19)

Vamos a continuar con el proyecto de agentes de Diseño Creativo.

Quiero implementar la integración completa de Stripe Checkout
para que mi agente Vera (identificador técnico Dot) pueda
generar enlaces de pago personalizados desde su panel /dot.

OBJETIVO

Automatizar el proceso de cobro de los trabajos realizados
por Vera con la menor intervención posible de mi parte.

Utilizaremos mi propia cuenta de Stripe.

No quiero crear productos ni enlaces manualmente desde
el Dashboard de Stripe para cada venta.

ANÁLISIS PREVIO

Revisa la implementación actual, especialmente:

src/lib/server/agents/payments/stripe.ts
src/lib/server/agents/payments/index.ts
src/lib/server/agents/payments/record.ts
src/lib/server/agents/payments/types.ts
src/components/dot/OrdersSection.tsx
src/components/agents/OrdersView.tsx
src/components/agents/SettingsView.tsx
src/pages/admin/api/user-vault/agents/integrations.ts
src/lib/turso.ts
src/middleware.ts

Analiza también los pedidos, presupuestos, aprobaciones,
permisos, métricas y facturación existentes.

Consulta la documentación oficial actualizada de Stripe
antes de implementar.

Respeta la arquitectura existente.

1. GENERACIÓN DE ENLACES DE PAGO

Implementa Stripe Checkout mediante el SDK oficial
de Stripe para Node.js.

Añade en cada pedido pendiente de cobro del panel /dot
las siguientes acciones:

- Generar enlace de pago.
- Copiar enlace de pago.
- Consultar estado del pago.
- Regenerar enlace caducado.

El servidor debe crear una Checkout Session con:

- Pago único.
- Moneda EUR.
- Importe dinámico en céntimos.
- Nombre descriptivo del servicio.
- Referencia del pedido.
- Metadata con identificadores internos mínimos.
- Página de éxito.
- Página de cancelación.
- URL de pago alojada por Stripe.

Utiliza price_data para establecer el importe dinámico
sin que Gabriel tenga que crear productos manualmente.

El importe final debe coincidir con el presupuesto aceptado.

No añadas impuestos adicionales al importe acordado.
Mantén el tratamiento fiscal separado y configurable.

2. REGLAS COMERCIALES

- Solo se puede generar un enlace para un pedido válido,
  aceptado, asignado al agente autenticado y pendiente de pago.

- El importe procede exclusivamente de la base de datos.

- El navegador no puede modificar el importe.

- Respeta los límites de aprobación existentes.

- Los encargos de 100 € o superiores requieren aprobación
  de Gabriel según la configuración del panel.

- No generes enlaces para pedidos cancelados, cobrados
  o reembolsados.

- Evita múltiples sesiones activas para el mismo pedido.

- Reutiliza el enlace activo cuando corresponda.

- Permite renovar enlaces caducados de forma segura.

- Utiliza claves de idempotencia y protección frente
  a solicitudes concurrentes.

- Coordina los cobros manuales con las sesiones de Stripe
  para evitar cobros duplicados.

3. WEBHOOK DE STRIPE

Implementa una ruta específica:

/api/webhooks/stripe

Debe procesar como mínimo:

- checkout.session.completed
- checkout.session.async_payment_succeeded
- checkout.session.async_payment_failed
- checkout.session.expired
- charge.refunded

Verifica la firma Stripe-Signature utilizando el cuerpo
original de la petición y el secreto del webhook.

El middleware actual exige Origin en las escrituras API.
Implementa una excepción exclusivamente para el POST
del webhook de Stripe, manteniendo la validación obligatoria
de su firma y todas las protecciones del resto de rutas.

Antes de confirmar cualquier cobro verifica:

- Autenticidad del evento.
- Entorno de prueba o producción.
- Identidad de la sesión asociada.
- Identidad del pedido.
- Importe exacto.
- Moneda.
- Estado payment_status igual a paid.
- Ausencia de duplicados.

No confirmes un pago únicamente porque el cliente
visite la página de éxito.

Gestiona eventos repetidos, concurrentes o desordenados
y devoluciones parciales o completas.

4. BASE DE DATOS

Reutiliza el sistema de agent_payments existente.

Añade las entidades o columnas necesarias para almacenar:

- Identificador de Checkout Session.
- Identificador del PaymentIntent.
- Referencia del pedido.
- Estado de la sesión.
- Fecha de creación y caducidad.
- Identificadores de eventos procesados.
- Comisiones reales cuando estén disponibles.
- Referencias de devoluciones.

Respeta las restricciones de unicidad existentes.

Registra las confirmaciones automáticas con su verdadero
origen Stripe, sin atribuirlas a Gabriel.

No guardes datos de tarjetas ni credenciales bancarias.

5. ACTUALIZACIÓN AUTOMÁTICA DEL PANEL

Cuando Stripe confirme un pago real:

- Actualiza el estado del pedido.
- Registra el cobro.
- Actualiza las métricas.
- Actualiza el progreso hacia los 60 €.
- Registra la actividad.
- Habilita la entrega cuando corresponda.
- Muestra la venta en Ventas de agentes de Autónomo.
- Evita crear facturas oficiales automáticamente.

Los pagos de prueba nunca deben incrementar los ingresos
reales ni afectar los registros fiscales.

6. INTERFAZ DE VERA

Dentro de /dot, en Pedidos, muestra:

- Importe pendiente.
- Estado del pago.
- Enlace de pago.
- Botón para copiar el enlace.
- Fecha de caducidad.
- Estado de confirmación.
- Posibilidad de solicitar intervención de Gabriel.

Utiliza estados visuales claros:

- Pendiente de generar enlace.
- Enlace generado.
- Esperando pago.
- Procesando pago.
- Pago confirmado.
- Pago fallido.
- Enlace caducado.
- Reembolso parcial.
- Reembolsado.

Vera podrá generar y copiar enlaces, pero nunca podrá:

- Confirmar pagos manualmente.
- Ejecutar devoluciones.
- Cambiar importes aprobados.
- Acceder a Stripe Dashboard.
- Consultar claves secretas.
- Acceder a datos bancarios.

7. PANEL ADMINISTRATIVO

En Agentes → Configuración → Integraciones,
sustituye el estado fijo de Stripe por información
real de configuración y verificación.

Distingue claramente entre:

- Sin configurar.
- Configurado en pruebas.
- Conexión verificada en pruebas.
- Configurado en producción.
- Error de configuración.

En Agentes → Pedidos y Ventas, muestra la referencia
del pago y sus datos económicos disponibles.

Mantén el diseño actual del portfolio.

8. PÁGINAS PARA EL CLIENTE

Crea dos páginas públicas integradas visualmente
con Diseño Creativo:

/pago/exito
/pago/cancelado

La página de éxito debe distinguir entre pago confirmado
y pago pendiente de confirmación.

Incluye un mensaje profesional de agradecimiento.

No expongas información privada de otros pedidos,
credenciales ni datos de administración.

9. VARIABLES DE ENTORNO

Documenta en .env.example las variables necesarias:

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_MODE=test
PUBLIC_SITE_URL=

Utiliza las convenciones del proyecto cuando corresponda.

Nunca solicites que pegue mis claves secretas en el chat.

Las introduciré personalmente en las variables
de entorno del servidor.

Valida que las claves correspondan al entorno seleccionado.

No expongas secretos al frontend ni a los logs.

10. PRUEBAS

Implementa pruebas automatizadas para:

- Generación de enlaces con importes dinámicos.
- Permisos entre agentes.
- Presupuestos por debajo y por encima del límite.
- Pedidos ya cobrados.
- Manipulación del importe.
- Sesiones caducadas.
- Eventos duplicados.
- Firma de webhook inválida.
- Importe o moneda incorrectos.
- Pagos pendientes.
- Pagos confirmados.
- Pagos fallidos.
- Reembolsos.
- Cobros manuales concurrentes.
- Separación entre pruebas y producción.
- Exclusión de pagos de prueba de las métricas reales.

Utiliza Vitest y proveedores simulados para las pruebas
automatizadas.

Prepara también una guía de prueba integral con Stripe
Sandbox y Stripe CLI.

11. RESTRICCIONES

- Trabaja inicialmente en local.
- No ejecutes builds.
- No despliegues en producción.
- No realices cobros reales.
- No modifiques bases de datos de producción.
- No hagas push.
- No contrates servicios.
- No debilites la seguridad existente.
- No actives Stripe en producción automáticamente.
- Conserva las funcionalidades existentes.

Implementa la solución completa localmente.

Cuando termines, explícame paso a paso:

1. Cómo obtener las claves de prueba de Stripe.
2. Dónde introducirlas.
3. Cómo configurar el webhook.
4. Cómo simular una compra completa.
5. Cómo verificar que el panel registra el pago.
6. Cómo pasar posteriormente a producción.
7. Qué instrucciones debo darle a Vera para utilizar
   esta nueva funcionalidad.
