// Stripe Checkout is not a PaymentProvider of recordPayment: Gabriel never registers a Stripe payment by hand.
// The flow lives in these modules:
// - stripe-config.ts   STRIPE_MODE / key / webhook secret / PUBLIC_SITE_URL validation (live only in production).
// - stripe-gateway.ts  the port (and stripe-sdk.ts, its official stripe-node adapter; stripe-fake.ts for tests).
// - checkout.ts        links of agent orders: generate, reuse, renew, sync from the Stripe API, refunds and the
//                      coordination with manual payments.
// - webhook.ts         /api/webhooks/stripe processing (signature, dedupe, re-read of the session).
// That is why getPaymentProvider("stripe") keeps refusing: there is no manual Stripe confirmation.
export {};
