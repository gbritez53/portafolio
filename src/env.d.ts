/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly CONTACT_PROVIDER?: 'webhook' | 'disabled';
  readonly CONTACT_WEBHOOK_URL?: string;
  readonly CONTACT_WEBHOOK_TOKEN?: string;
  readonly PUBLIC_SITE_URL?: string;
  readonly PUBLIC_CONTACT_EMAIL?: string;
  readonly PUBLIC_WHATSAPP_URL?: string;
  readonly TURSO_DATABASE_URL?: string;
  readonly TURSO_AUTH_TOKEN?: string;
  readonly WEBAUTHN_RP_ID?: string;
  readonly WEBAUTHN_RP_NAME?: string;
  readonly WEBAUTHN_ORIGINS?: string;
  /** Id del usuario de la boveda que es el propietario de Agentes (sin definir: nadie tiene acceso). */
  readonly AGENTS_OWNER_USER_ID?: string;
  /** Stripe secret key (sk_/rk_), server only. Its test/live prefix must match STRIPE_MODE. */
  readonly STRIPE_SECRET_KEY?: string;
  /** Signing secret of the Stripe webhook endpoint (whsec_), server only. */
  readonly STRIPE_WEBHOOK_SECRET?: string;
  /** test (default) or live. live is refused outside production. */
  readonly STRIPE_MODE?: 'test' | 'live';
}

interface ImportMeta { readonly env: ImportMetaEnv }

declare namespace App {
  interface Locals {
    /** Usuario de la boveda resuelto por el middleware a partir de la sesion de boveda. */
    userId?: string;
    /** Agente resuelto por el middleware a partir de su propia sesion (solo en /api/agent/*). */
    agentId?: string;
  }
}
