// Stripe (futuro, NO implementado). No hay dependencias ni credenciales de Stripe en este proyecto.
//
// Esbozo del proveedor cuando se integre Stripe Checkout:
//
//   export const stripeProvider: PaymentProvider = {
//     id: "stripe",
//     simulated: false,
//     label: PAYMENT_PROVIDER_LABELS.stripe,
//     async register(command) {
//       // 1. Crear la Checkout Session con la clave secreta del servidor (nunca en el navegador ni en logs),
//       //    con `metadata.paymentId = command.paymentId` y una idempotency key derivada de paymentId.
//       // 2. Devolver { providerRef: session.id, status: "pending", confirmedAt: null }.
//       //    El cobro NO se confirma aqui: solo el webhook verificado lo pasa a "confirmed".
//     },
//   };
//
// Webhook de confirmacion (futuro), en su propia ruta, por ejemplo `src/pages/api/webhooks/stripe.ts`:
// - Ruta dedicada y fuera de /admin y /api/agent. Verifica la firma `Stripe-Signature` (HMAC con el secreto
//   del webhook, tolerancia de tiempo) sobre el cuerpo en bruto antes de leer nada; sin firma valida, 400.
// - El middleware comprueba Origin en todas las escrituras de /api/; los webhooks no envian Origin. Hara falta
//   una excepcion explicita y estrecha SOLO para esa ruta exacta y solo POST, sin desactivar la comprobacion
//   general. Esa excepcion NO esta implementada ahora.
// - Idempotente: UPDATE agent_payments SET status = 'confirmed' WHERE provider = 'stripe' AND provider_ref = ?
//   AND status = 'pending', junto con su fila de agent_activity (actor 'system', source 'server') en el mismo batch.
//   El indice de un solo cobro confirmado por pedido impide cobrar dos veces el mismo pedido.
export {};
