# L1 — Verbatim request (2026-12-17)

Quiero que implementes una nueva funcionalidad en mi proyecto
Diseño Creativo (discreativo.com).

El proyecto se encuentra en:

~/Desktop/dev/portafolio

Debes construir un panel de gestión de agentes de inteligencia
artificial y un espacio de trabajo independiente para mi agente Dot.

IMPORTANTE: Dot ya existe dentro de ChatGPT. Tiene su propio
ordenador y navegador en la nube. No tienes que desarrollar otro
agente, contratar servicios de IA ni integrar la API de OpenAI.

Tu trabajo consiste en construir la herramienta web que Dot
utilizará para gestionar sus operaciones comerciales y que yo
utilizaré para supervisarlo.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. ANÁLISIS PREVIO OBLIGATORIO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Antes de modificar cualquier archivo:

- Lee las instrucciones locales del proyecto.
- Comprueba la rama actual y los cambios existentes.
- Analiza la arquitectura completa.
- Identifica los componentes reutilizables.
- Analiza el sistema de autenticación.
- Analiza el funcionamiento de la bóveda cifrada.
- Analiza la separación de datos entre usuarios.
- Analiza el esquema de base de datos.
- Analiza las secciones Clientes, Gastos y Autónomo.
- Analiza el sistema de diseño y los patrones visuales.

Presta especial atención a:

src/components/Dashboard.tsx
src/components/SectionSwitcher.tsx
src/components/autonomo/AutonomoView.tsx
src/hooks/useUserVault.ts
src/hooks/useVaultAutonomo.ts
src/lib/turso.ts
src/lib/server/client-access.ts
src/lib/vault/
src/lib/autonomo/
src/types/autonomo.ts
src/middleware.ts
src/pages/admin/api/user-vault/
src/pages/api/contact.ts
astro.config.mjs
vercel.json

Comprueba las rutas reales antes de utilizarlas.

El proyecto utiliza actualmente Astro, React, TypeScript,
Tailwind CSS, Turso/libSQL y Vercel.

Respeta las convenciones existentes y conserva todas las
funcionalidades actuales.

Después del análisis, presenta un resumen breve de la solución
y continúa con la implementación sin esperar confirmaciones
rutinarias.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
2. OBJETIVO DEL NEGOCIO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Estoy realizando un experimento empresarial con un agente
de inteligencia artificial llamado Dot.

Dot trabaja exclusivamente bajo la marca Diseño Creativo.

Su primera misión es conseguir 60 € reales mediante la venta
de pequeños servicios digitales, sin inversión inicial.

Dot puede:

- Buscar oportunidades en Internet.
- Atender solicitudes entrantes.
- Preparar presupuestos.
- Negociar precios.
- Cerrar ventas autorizadas.
- Realizar trabajos digitales.
- Gestionar entregas.
- Registrar su actividad.

Reglas comerciales:

- Objetivo inicial: 60 € cobrados.
- Inversión inicial: 0 €.
- Sin precio mínimo establecido.
- Presupuestos inferiores a 100 €: autónomos.
- Presupuestos de 100 € o superiores: aprobación de Gabriel.
- Moneda: EUR.
- Zona horaria: Europe/Madrid.

El sistema debe permitir incorporar más agentes en el futuro,
aunque inicialmente solo existirá Dot.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
3. ARQUITECTURA FUNCIONAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Implementa dos espacios diferenciados.

A. PANEL PRIVADO DE GABRIEL

Dentro del panel existente /admin, añade una nueva pestaña
llamada "Agentes".

Debe respetar el sistema actual de navegación mediante React.

El selector actual contiene cinco secciones y algunos cálculos
de posición y anchura están definidos manualmente. Adáptalo
para admitir una sexta sección sin romper el diseño móvil.

B. ESPACIO OPERATIVO DE DOT

Crea una ruta independiente:

/dot

Esta será la interfaz que utilizará mi Dot de ChatGPT mediante
su navegador en la nube.

Debe funcionar de forma autónoma y tener una autenticación
completamente independiente del panel administrativo.

Dot nunca debe necesitar mi contraseña maestra, mi passkey,
mi bóveda ni mi sesión administrativa.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
4. PANEL PRIVADO — AGENTES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Diseña un dashboard profesional integrado visualmente con
el resto de mi aplicación.

Debe incluir las siguientes vistas.

RESUMEN

- Agentes registrados.
- Última actividad de cada agente.
- Estado de acceso.
- Objetivo económico.
- Progreso hacia los 60 €.
- Total cobrado.
- Presupuestos enviados.
- Ventas cerradas.
- Ingresos pendientes.
- Trabajos en curso.
- Trabajos entregados.
- Comisiones.
- Gastos.
- Margen estimado.
- Tasa de conversión.
- Actividad reciente.

No muestres estados ficticios como "Dot está trabajando"
si no existe información real que lo demuestre.

Utiliza fecha de última actividad cuando no sea posible
determinar su estado actual.

OPORTUNIDADES

Permite consultar todas las oportunidades encontradas por Dot.

Cada oportunidad debe contener:

- Identificador.
- Fecha de detección.
- Agente responsable.
- Nombre o alias del posible cliente.
- Canal de origen.
- URL de la oportunidad.
- Descripción.
- Servicio solicitado.
- Presupuesto estimado.
- Dificultad.
- Prioridad.
- Estado.
- Notas.
- Próximo seguimiento.
- Historial de acciones.

Estados posibles:

- Detectada.
- Analizada.
- Contactada.
- En negociación.
- Convertida.
- Descartada.

PRESUPUESTOS

Permite visualizar:

- Número de presupuesto.
- Cliente.
- Agente.
- Conceptos.
- Alcance.
- Precio total.
- Plazo de entrega.
- Revisiones incluidas.
- Estado.
- Fecha de creación.
- Fecha de aceptación.
- Historial de cambios.

Implementa una bandeja de aprobaciones donde pueda:

- Aprobar.
- Rechazar.
- Solicitar modificaciones.
- Añadir instrucciones.

Los presupuestos de 100 € o superiores deben quedar
bloqueados hasta mi aprobación.

El servidor debe aplicar esta regla, incluyendo modificaciones
posteriores, descuentos y ampliaciones del mismo trabajo.

Una modificación relevante invalida la aprobación anterior.

PEDIDOS

Cada pedido debe mostrar:

- Código de pedido.
- Cliente.
- Presupuesto asociado.
- Agente responsable.
- Servicio contratado.
- Importe.
- Estado del cobro.
- Estado del trabajo.
- Fecha límite.
- Entregables.
- Revisiones.
- Historial.

VENTAS

Mostrar por separado:

- Total cobrado.
- Base imponible cuando esté determinada.
- IVA cuando corresponda.
- Comisiones.
- Gastos asociados.
- Margen estimado.
- Estado de facturación.

No inventes importes fiscales desconocidos.

El progreso hacia los 60 € se calcula únicamente con
cobros reales confirmados, descontando devoluciones.

ACTIVIDAD

Implementa una cronología de operaciones con:

- Fecha y hora.
- Actor.
- Acción realizada.
- Entidad afectada.
- Resultado.
- Referencia a la evidencia cuando exista.

El historial debe generarse desde el servidor.

Dot no podrá borrar ni modificar el historial de auditoría.

CONFIGURACIÓN

Desde mi cuenta quiero poder:

- Activar o suspender el acceso de Dot al panel.
- Revocar sus sesiones.
- Restablecer su acceso.
- Modificar el objetivo económico.
- Configurar el límite de aprobación.
- Consultar sus permisos.
- Consultar su última actividad.
- Gestionar instrucciones operativas.
- Consultar el estado de las integraciones.

Aclara visualmente que estos controles afectan al acceso
al panel y no controlan directamente el agente de ChatGPT.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
5. ESPACIO DE TRABAJO /dot
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Diseña esta interfaz específicamente para que un agente
que utiliza un navegador pueda manejarla con facilidad.

Debe contener:

- Mi misión.
- Objetivos.
- Oportunidades.
- Presupuestos.
- Pedidos.
- Entregas.
- Solicitudes recibidas.
- Aprobaciones pendientes.
- Registro de actividad.
- Instrucciones de Gabriel.

Acciones principales:

- Registrar oportunidad.
- Actualizar oportunidad.
- Crear presupuesto.
- Solicitar aprobación.
- Registrar contacto realizado.
- Registrar respuesta del cliente.
- Registrar aceptación con evidencia.
- Crear pedido.
- Actualizar progreso.
- Adjuntar entregable.
- Registrar entrega.
- Solicitar intervención de Gabriel.

Prioriza:

- HTML semántico.
- Botones con textos descriptivos.
- Formularios con etiquetas explícitas.
- Navegación predecible.
- Identificadores estables.
- Mensajes de éxito y error claros.
- Accesibilidad mediante teclado.
- Confirmaciones visibles.
- Tablas y filtros comprensibles.
- Ausencia de acciones esenciales que dependan del hover.

Evita interfaces que dificulten innecesariamente la
automatización mediante un navegador.

No simules el envío de correos, la comunicación con clientes
ni la ejecución de trabajos que ocurren fuera del sistema.

Distingue claramente entre acciones registradas por Dot y
eventos verificados automáticamente por el servidor.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
6. AUTENTICACIÓN Y SEGURIDAD
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Este apartado es crítico.

Implementa identidades y sesiones independientes para agentes.
Reutiliza las primitivas seguras existentes cuando corresponda.

El acceso de Dot deberá poder configurarse desde mi panel
mediante un procedimiento seguro de vinculación.

Requisitos:

- Credenciales independientes y revocables.
- Invitación inicial de un solo uso y con caducidad.
- Almacenamiento seguro de credenciales.
- Cookies HttpOnly, Secure en producción y SameSite adecuado.
- Sesiones con expiración.
- Protección contra CSRF.
- Limitación de intentos de autenticación.
- Validación de permisos en el servidor.
- Aislamiento por propietario y agente.
- Revocación efectiva de sesiones.
- Denegación por defecto.
- Validación de entradas.
- Protección de archivos privados.
- No exponer secretos en el navegador, URLs o logs.

El acceso administrativo a Agentes debe estar restringido
a mi identidad de propietario autorizada en el servidor.

No asumas que cualquier usuario que desbloquee su bóveda
es el propietario de Diseño Creativo.

Dot únicamente podrá acceder a sus operaciones asignadas.

Dot no podrá:

- Entrar en /admin utilizando su sesión de agente.
- Consultar mis contraseñas.
- Desbloquear mi bóveda.
- Consultar mis documentos fiscales.
- Acceder a mis finanzas personales.
- Consultar clientes ajenos a sus encargos.
- Modificar configuraciones administrativas.
- Aprobar sus propios presupuestos restringidos.
- Confirmar pagos por sí mismo.
- Emitir facturas oficiales.
- Cambiar su límite económico.
- Consultar las credenciales de Stripe.
- Eliminar registros de auditoría.

No debilites el middleware actual para permitir el acceso
de Dot. Crea una frontera de autenticación independiente.

No confíes en datos enviados por el frontend para determinar
el propietario, los permisos o el estado de un pago.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
7. BASE DE DATOS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Utiliza Turso/libSQL siguiendo los patrones del proyecto.

Evalúa incorporar entidades equivalentes a:

- agents
- agent_sessions
- agent_invitations
- agent_settings
- agent_opportunities
- agent_quotes
- agent_quote_approvals
- agent_orders
- agent_deliveries
- agent_payments
- agent_activity
- agent_instructions

Adapta los nombres y la estructura a la arquitectura real.

Requisitos:

- Importes en céntimos enteros.
- Identificadores estables.
- Fechas consistentes.
- Relaciones e índices adecuados.
- Restricciones de unicidad.
- Operaciones atómicas cuando corresponda.
- Prevención de registros duplicados.
- Idempotencia ante reintentos.
- Control de modificaciones concurrentes.
- Aislamiento entre usuarios y agentes.

No reutilices la tabla de pagos de suscripciones para
registrar encargos puntuales.

No alteres destructivamente las tablas actuales.

No ejecutes migraciones contra producción.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
8. INTEGRACIÓN CON AUTÓNOMO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Dentro de la sección Autónomo incorpora una vista llamada:

"Ventas de agentes"

Cuando exista un cobro confirmado, quiero poder revisar:

- Pedido de origen.
- Agente.
- Cliente.
- Concepto.
- Total cobrado.
- Comisiones.
- Gastos.
- Datos disponibles para facturación.

Permite preparar un borrador privado para revisión.

El proyecto actual registra facturas emitidas externamente.
Respeta ese funcionamiento.

Los borradores deben persistirse por separado y quedar
excluidos de los cálculos fiscales hasta que corresponda
registrar la factura emitida.

La transformación de una venta en un borrador privado
debe realizarse después de desbloquear mi bóveda,
utilizando el cifrado existente en el navegador.

Evita importar una misma venta dos veces.

Dot nunca debe obtener las claves de cifrado ni acceder
al contenido privado de Autónomo.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
9. INTEGRACIONES FUTURAS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Prepara la arquitectura para integrar posteriormente:

- Stripe Checkout.
- Webhooks de confirmación de pago.
- Correo electrónico.
- Solicitudes del formulario web.
- Área privada del cliente mediante enlace temporal.
- Entrega de archivos privados.

No contrates servicios ni exijas credenciales reales para
que funcione la primera versión local.

Para la primera versión implementa un proveedor de pagos
simulado exclusivamente para pruebas locales.

La simulación debe estar aislada de producción y claramente
identificada.

Nunca permitas que un pago simulado aumente el contador
de ingresos reales.

Diseña las integraciones mediante interfaces desacopladas
para sustituir los proveedores posteriormente.

Ten en cuenta que el middleware actual comprueba Origin
en las escrituras. Los futuros webhooks externos requerirán
una ruta específica y verificación criptográfica propia,
sin desactivar las protecciones generales.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
10. DISEÑO VISUAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Respeta completamente la identidad visual del panel actual.

Analiza y reutiliza:

- Tipografías.
- Paleta de colores.
- Botones.
- Espaciados.
- Tarjetas.
- Formularios.
- Iconografía.
- Animaciones.
- Modales.
- Estados de carga.
- Comportamiento responsive.

Utiliza Lucide React si corresponde al patrón existente.

Quiero que la sección Agentes parezca una parte original
del producto.

El espacio /dot puede tener una identidad propia dentro
de Diseño Creativo, manteniendo coherencia visual.

Incluye estados vacíos profesionales, indicadores de progreso,
filtros y vistas adaptadas a ordenador y móvil.

Toda la interfaz debe estar en español.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
11. ESCENARIO DE PRUEBA COMPLETO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Implementa y verifica localmente este escenario con datos
exclusivamente ficticios:

1. Gabriel habilita a Dot.
2. Dot inicia sesión desde /dot.
3. Dot registra una oportunidad.
4. Cliente ficticio: Clara.
5. Servicio: convertir un catálogo PDF de 80 productos
   en un archivo Excel.
6. Dot prepara un presupuesto de 25 €.
7. El sistema permite avanzar sin aprobación.
8. Se registra la aceptación ficticia.
9. Se simula el pago.
10. Dot registra la preparación del trabajo.
11. Dot registra la entrega.
12. Gabriel consulta la operación.
13. Gabriel desbloquea su bóveda.
14. Gabriel prepara un borrador privado.
15. La operación queda vinculada sin duplicarse.

Comprueba también:

- Presupuesto de 99,99 € permitido.
- Presupuesto de 100 € bloqueado.
- Presupuesto de 150 € pendiente de aprobación.
- Rechazo de presupuesto.
- Cambio posterior de importe.
- Intento de autoaprobación.
- Intento de acceso a otro agente.
- Intento de acceso a la bóveda.
- Sesión revocada.
- Pago duplicado.
- Entrega antes del cobro.
- Duplicación de borrador.
- Exclusión de datos simulados de las métricas reales.
- Ausencia de cambios fiscales al guardar un borrador.
- Conservación del funcionamiento de las secciones existentes.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
12. IMPLEMENTACIÓN Y ENTREGA
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Trabaja de forma incremental y utiliza las convenciones
arquitectónicas del proyecto.

Aplica separación de responsabilidades, componentes
presentacionales, hooks, lógica de dominio y adaptadores
cuando corresponda.

Mantén el código sencillo y preparado para una futura
migración a un servidor propio.

Condiciones:

- Trabaja únicamente en local.
- Conserva todos los cambios existentes.
- No ejecutes npm run build ni astro build.
- Utiliza Vitest y las comprobaciones de tipos disponibles.
- Escribe pruebas antes de implementar las reglas de negocio.
- No utilices bases de datos reales para las pruebas.
- No publiques cambios.
- No hagas push.
- No despliegues en Vercel.
- No contrates servicios.
- No contactes clientes reales.
- No realices cobros reales.
- No instales dependencias innecesarias.
- No muestres secretos ni datos privados.
- No crees un segundo agente de inteligencia artificial.
- No integres APIs de IA de pago.

El objetivo es entregar una primera versión funcional,
persistente y verificable del panel, no una maqueta
con botones sin funcionamiento.

Al terminar, entrégame:

1. Resumen de lo implementado.
2. Arquitectura resultante.
3. Archivos creados y modificados.
4. Tablas incorporadas.
5. Pruebas ejecutadas y resultados.
6. Funcionalidades pendientes.
7. Instrucciones para probarlo localmente.
8. Procedimiento seguro para vincular mi Dot.
9. Requisitos para hacerlo accesible desde su navegador
   en la nube.
10. Un prompt específico para entregar a Dot explicándole
    cómo utilizar el panel que acabas de construir.

Empieza analizando el repositorio y continúa con la
implementación autorizada.

---

Como referencia visual y funcional, lee también el prototipo ubicado en:

~/Desktop/Diseno-Creativo-Dot.html

Utilízalo para comprender el flujo entre Dot, el cliente y Autónomo. Adapta su diseño al sistema visual existente de mi portfolio y prioriza los requisitos del prompt anterior cuando existan diferencias.

---

Usa ODD para implementarlo, nada de SDD
