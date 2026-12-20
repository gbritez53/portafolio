import { createClient, type Client } from "@libsql/client";
import { evaluateTursoConfig } from "@/lib/turso-config";
import { currentEnvironment } from "@/lib/server/environment";

let database: Client | undefined;
let schemaPromise: Promise<void> | undefined;

export class TursoConfigurationError extends Error {
  constructor() {
    super("Turso no está configurado");
    this.name = "TursoConfigurationError";
  }
}

function getClient(): Client {
  if (database) return database;

  // A remote database always needs its token; only a local file (never in Production) may go without one.
  const connection = evaluateTursoConfig(import.meta.env.TURSO_DATABASE_URL, import.meta.env.TURSO_AUTH_TOKEN, currentEnvironment());
  if (!connection) throw new TursoConfigurationError();

  database = createClient(connection);
  return database;
}

/** Net of the confirmed payments of order `NEW.id` that a real order may count: never simulated ones. */
const REAL_NET = `(SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount_cents ELSE amount_cents END), 0)
  FROM agent_payments WHERE order_id = NEW.id AND status = 'confirmed' AND simulated = 0)`;

/**
 * Real vs test orders (D9), enforced by the database whatever the code does:
 * - an order's `sandbox` flag is set once, at creation, and never changes;
 * - a simulated payment (local simulation or Stripe test mode) is never stored for a real order;
 * - a real charge (manual or live Stripe) is never stored for a test order; existing rows are left as they are, and a
 *   refund of a historical real charge stays possible;
 * - a Stripe link's mode matches its order: test links only for test orders, live links only for real ones;
 * - a real order becomes delivered only when real payments cover it.
 */
export const AGENT_ORDER_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS agent_orders_sandbox_immutable BEFORE UPDATE OF sandbox ON agent_orders
    WHEN NEW.sandbox IS NOT OLD.sandbox
    BEGIN SELECT RAISE(ABORT, 'agent_orders.sandbox is immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_payments_simulated_insert_needs_test_order BEFORE INSERT ON agent_payments
    WHEN NEW.simulated = 1 AND (SELECT sandbox FROM agent_orders WHERE id = NEW.order_id) = 0
    BEGIN SELECT RAISE(ABORT, 'simulated payment on a real order'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_payments_simulated_update_needs_test_order BEFORE UPDATE OF simulated, order_id ON agent_payments
    WHEN NEW.simulated = 1 AND (SELECT sandbox FROM agent_orders WHERE id = NEW.order_id) = 0
    BEGIN SELECT RAISE(ABORT, 'simulated payment on a real order'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_payments_real_insert_needs_real_order BEFORE INSERT ON agent_payments
    WHEN NEW.kind = 'payment' AND NEW.simulated = 0 AND (SELECT sandbox FROM agent_orders WHERE id = NEW.order_id) = 1
    BEGIN SELECT RAISE(ABORT, 'real payment on a test order'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_payments_real_update_needs_real_order BEFORE UPDATE OF kind, simulated, order_id ON agent_payments
    WHEN NEW.kind = 'payment' AND NEW.simulated = 0 AND (SELECT sandbox FROM agent_orders WHERE id = NEW.order_id) = 1
      AND (NEW.kind IS NOT OLD.kind OR NEW.simulated IS NOT OLD.simulated OR NEW.order_id IS NOT OLD.order_id)
    BEGIN SELECT RAISE(ABORT, 'real payment on a test order'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_checkout_sessions_mode_matches_order BEFORE INSERT ON agent_checkout_sessions
    WHEN NEW.livemode = (SELECT sandbox FROM agent_orders WHERE id = NEW.order_id)
    BEGIN SELECT RAISE(ABORT, 'checkout link: order mode mismatch'); END`,
  `CREATE TRIGGER IF NOT EXISTS agent_orders_real_delivery_needs_real_payment BEFORE UPDATE OF work_status ON agent_orders
    WHEN NEW.work_status = 'delivered' AND OLD.work_status <> 'delivered' AND NEW.sandbox = 0 AND NEW.amount_cents > 0
      AND (${REAL_NET} < NEW.amount_cents
        OR NOT EXISTS (SELECT 1 FROM agent_payments WHERE order_id = NEW.id AND status = 'confirmed' AND kind = 'payment' AND simulated = 0))
    BEGIN SELECT RAISE(ABORT, 'a real order needs real payments to be delivered'); END`,
];

export async function getTurso(): Promise<Client> {
  const client = getClient();

  schemaPromise ??= (async () => {
    await client.batch([
      `CREATE TABLE IF NOT EXISTS vault_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          salt TEXT NOT NULL,
          verifier_ciphertext TEXT NOT NULL,
          verifier_iv TEXT NOT NULL,
          kdf_iterations INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS site_sessions (
          token_hash TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS credentials (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          platform TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT '',
          group_name TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL DEFAULT '',
          provider TEXT,
          login_method TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          username TEXT NOT NULL DEFAULT '',
          encrypted_password TEXT,
          password_iv TEXT,
          login_credential_id TEXT,
          email_credential_id TEXT,
          access_instructions TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          favorite INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (login_credential_id) REFERENCES credentials(id),
          FOREIGN KEY (email_credential_id) REFERENCES credentials(id)
        )`,
      `CREATE TABLE IF NOT EXISTS credential_group_settings (
          name TEXT PRIMARY KEY COLLATE NOCASE,
          hidden INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 999,
          color TEXT NOT NULL DEFAULT '#9CA3AF',
          color_customized INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS clients (
          id TEXT PRIMARY KEY,
          client_name TEXT NOT NULL,
          business_name TEXT NOT NULL DEFAULT '',
          website_url TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS subscriptions (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL REFERENCES clients(id),
          type TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT '',
          billing_interval TEXT NOT NULL,
          amount REAL NOT NULL DEFAULT 0,
          next_due_date TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS payments (
          id TEXT PRIMARY KEY,
          subscription_id TEXT NOT NULL REFERENCES subscriptions(id),
          amount REAL NOT NULL,
          paid_at TEXT NOT NULL,
          periods INTEGER NOT NULL DEFAULT 1,
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS vault_users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
          recovery_auth_hash TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS webauthn_credentials (
          credential_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          public_key TEXT NOT NULL,
          counter INTEGER NOT NULL DEFAULT 0,
          transports TEXT NOT NULL DEFAULT '',
          prf_capable INTEGER NOT NULL DEFAULT 0,
          label TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_used_at TEXT
        )`,
      `CREATE TABLE IF NOT EXISTS vault_key_wrappers (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          kind TEXT NOT NULL CHECK (kind IN ('passkey', 'recovery')),
          webauthn_credential_id TEXT UNIQUE REFERENCES webauthn_credentials(credential_id),
          version INTEGER NOT NULL DEFAULT 1,
          kdf TEXT NOT NULL CHECK (kdf IN ('hkdf-sha256', 'pbkdf2-sha256')),
          kdf_salt TEXT NOT NULL,
          kdf_iters INTEGER,
          iv TEXT NOT NULL,
          wrapped_dek TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS vault_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          panel_token_hash TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL DEFAULT 0
        )`,
      `CREATE TABLE IF NOT EXISTS webauthn_challenges (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          purpose TEXT NOT NULL CHECK (purpose IN ('register', 'authenticate', 'step_up')),
          challenge TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS login_attempts (
          key TEXT PRIMARY KEY,
          count INTEGER NOT NULL DEFAULT 0,
          window_expires_at INTEGER NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS panel_auth (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          password_hash TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS vault_user_settings (
          user_id TEXT PRIMARY KEY REFERENCES vault_users(id),
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      // Finanzas personales: cada fila es un blob cifrado con la DEK del usuario.
      `CREATE TABLE IF NOT EXISTS finance_entries (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS finance_settings (
          user_id TEXT PRIMARY KEY REFERENCES vault_users(id),
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      // Lista del super compartida por todo el panel: no va cifrada por usuario (no se podria compartir).
      `CREATE TABLE IF NOT EXISTS shopping_items (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          quantity TEXT NOT NULL DEFAULT '',
          price INTEGER,
          checked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      // Autonomo: facturas registradas y ajustes, tambien cifrados con la DEK.
      `CREATE TABLE IF NOT EXISTS autonomo_invoices (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      `CREATE TABLE IF NOT EXISTS autonomo_settings (
          user_id TEXT PRIMARY KEY REFERENCES vault_users(id),
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      // Documentos: el archivo cifrado vive en Vercel Blob (pathname); aqui solo sus datos cifrados.
      `CREATE TABLE IF NOT EXISTS autonomo_documents (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          pathname TEXT NOT NULL,
          size INTEGER NOT NULL,
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
      // Borradores privados de factura (p. ej. de una venta de agente): cifrados en el navegador con la DEK.
      // Tabla aparte de autonomo_invoices: nunca entran en los calculos fiscales. Una venta, un borrador por usuario.
      `CREATE TABLE IF NOT EXISTS autonomo_invoice_drafts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES vault_users(id),
          source_kind TEXT NOT NULL,
          source_id TEXT NOT NULL,
          payload TEXT NOT NULL,
          payload_iv TEXT NOT NULL,
          payload_version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (user_id, source_kind, source_id)
        )`,
      "CREATE INDEX IF NOT EXISTS autonomo_invoices_user_id_idx ON autonomo_invoices(user_id)",
      "CREATE INDEX IF NOT EXISTS autonomo_invoice_drafts_source_idx ON autonomo_invoice_drafts(source_kind, source_id)",
      "CREATE INDEX IF NOT EXISTS autonomo_documents_user_id_idx ON autonomo_documents(user_id)",
      "CREATE INDEX IF NOT EXISTS credentials_name_idx ON credentials(name)",
      "CREATE INDEX IF NOT EXISTS credentials_group_name_idx ON credentials(group_name)",
      "CREATE INDEX IF NOT EXISTS payments_subscription_id_idx ON payments(subscription_id)",
      "CREATE INDEX IF NOT EXISTS subscriptions_client_id_idx ON subscriptions(client_id)",
      "CREATE INDEX IF NOT EXISTS subscriptions_next_due_date_idx ON subscriptions(next_due_date)",
      "CREATE INDEX IF NOT EXISTS webauthn_credentials_user_id_idx ON webauthn_credentials(user_id)",
      "CREATE INDEX IF NOT EXISTS vault_key_wrappers_user_id_idx ON vault_key_wrappers(user_id)",
      "CREATE INDEX IF NOT EXISTS vault_sessions_expires_at_idx ON vault_sessions(expires_at)",
      "CREATE INDEX IF NOT EXISTS finance_entries_user_id_idx ON finance_entries(user_id)",
      // Agentes (Dot): identidad y sesiones propias, independientes del panel y de la boveda.
      // Importes en centimos enteros; fechas de negocio en ISO (UTC); caducidades en epoch ms.
      `CREATE TABLE IF NOT EXISTS agents (
          id TEXT PRIMARY KEY,
          handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
          display_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
          passphrase_hash TEXT,
          credential_updated_at TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_sessions (
          token_hash TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_invitations (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          code_hash TEXT NOT NULL UNIQUE,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          created_by TEXT NOT NULL DEFAULT '',
          used_at INTEGER,
          redeem_ref TEXT
        )`,
      `CREATE TABLE IF NOT EXISTS agent_settings (
          agent_id TEXT PRIMARY KEY REFERENCES agents(id),
          goal_cents INTEGER NOT NULL DEFAULT 6000 CHECK (goal_cents >= 0),
          approval_threshold_cents INTEGER NOT NULL DEFAULT 10000 CHECK (approval_threshold_cents >= 0),
          currency TEXT NOT NULL DEFAULT 'EUR',
          timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
          vat_rate_bps INTEGER CHECK (vat_rate_bps IS NULL OR vat_rate_bps BETWEEN 0 AND 10000),
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_opportunities (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          origin TEXT NOT NULL DEFAULT 'found' CHECK (origin IN ('found', 'inbound')),
          detected_at TEXT NOT NULL,
          client_alias TEXT NOT NULL,
          channel TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          service TEXT NOT NULL DEFAULT '',
          estimated_cents INTEGER CHECK (estimated_cents IS NULL OR estimated_cents >= 0),
          difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('low', 'medium', 'high')),
          priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
          status TEXT NOT NULL DEFAULT 'detected' CHECK (status IN ('detected', 'analyzed', 'contacted', 'negotiating', 'converted', 'discarded')),
          notes TEXT NOT NULL DEFAULT '',
          next_follow_up TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_quotes (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          opportunity_id TEXT NOT NULL REFERENCES agent_opportunities(id),
          number TEXT NOT NULL UNIQUE,
          client_name TEXT NOT NULL,
          items TEXT NOT NULL,
          subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
          discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
          total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
          scope TEXT NOT NULL,
          delivery_days INTEGER NOT NULL,
          revisions_included INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'changes_requested', 'rejected', 'sent', 'accepted', 'cancelled')),
          revision INTEGER NOT NULL DEFAULT 1,
          content_hash TEXT NOT NULL,
          client_response TEXT NOT NULL DEFAULT '',
          acceptance_evidence TEXT NOT NULL DEFAULT '',
          acceptance_evidence_url TEXT NOT NULL DEFAULT '',
          sent_at TEXT,
          accepted_at TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      // Cada decision queda atada a una revision: si el contenido cambia, la aprobacion deja de valer.
      `CREATE TABLE IF NOT EXISTS agent_quote_approvals (
          id TEXT PRIMARY KEY,
          quote_id TEXT NOT NULL REFERENCES agent_quotes(id),
          agent_id TEXT NOT NULL REFERENCES agents(id),
          revision INTEGER NOT NULL,
          decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes_requested')),
          note TEXT NOT NULL DEFAULT '',
          decided_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_orders (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          quote_id TEXT NOT NULL UNIQUE REFERENCES agent_quotes(id),
          opportunity_id TEXT NOT NULL REFERENCES agent_opportunities(id),
          code TEXT NOT NULL UNIQUE,
          client_name TEXT NOT NULL,
          service TEXT NOT NULL,
          amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
          work_status TEXT NOT NULL DEFAULT 'pending' CHECK (work_status IN ('pending', 'in_progress', 'ready', 'delivered', 'cancelled')),
          progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
          progress_note TEXT NOT NULL DEFAULT '',
          due_on TEXT,
          revisions_included INTEGER NOT NULL DEFAULT 0,
          revisions_used INTEGER NOT NULL DEFAULT 0,
          delivery_note TEXT NOT NULL DEFAULT '',
          delivered_at TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          sandbox INTEGER NOT NULL DEFAULT 0 CHECK (sandbox IN (0, 1))
        )`,
      // Entregables: referencias (nombre + enlace o descripcion). La subida de archivos privados queda pendiente.
      `CREATE TABLE IF NOT EXISTS agent_deliveries (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL REFERENCES agent_orders(id),
          agent_id TEXT NOT NULL REFERENCES agents(id),
          name TEXT NOT NULL,
          reference TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
      // Cobros de encargos puntuales (no se reutiliza la tabla payments de suscripciones).
      `CREATE TABLE IF NOT EXISTS agent_payments (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL REFERENCES agent_orders(id),
          agent_id TEXT NOT NULL REFERENCES agents(id),
          provider TEXT NOT NULL CHECK (provider IN ('manual', 'simulated', 'stripe')),
          provider_ref TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund')),
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
          commission_cents INTEGER NOT NULL DEFAULT 0 CHECK (commission_cents >= 0),
          status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed')),
          simulated INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0, 1)),
          note TEXT NOT NULL DEFAULT '',
          confirmed_by TEXT NOT NULL DEFAULT '',
          confirmed_at TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (provider, provider_ref),
          CHECK (simulated = (provider = 'simulated'))
        )`,
      // Stripe Checkout links of agent orders: one row per link attempt. The amount is copied from the order on the
      // server. No card or bank data is stored. payment_id points to the agent_payments row once Stripe confirms.
      `CREATE TABLE IF NOT EXISTS agent_checkout_sessions (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL REFERENCES agent_orders(id),
          agent_id TEXT NOT NULL REFERENCES agents(id),
          livemode INTEGER NOT NULL CHECK (livemode IN (0, 1)),
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
          currency TEXT NOT NULL CHECK (currency = 'eur'),
          status TEXT NOT NULL CHECK (status IN ('creating', 'open', 'processing', 'paid', 'failed', 'expired', 'canceled', 'needs_review')),
          stripe_session_id TEXT UNIQUE,
          payment_intent_id TEXT,
          url TEXT NOT NULL DEFAULT '',
          payment_id TEXT REFERENCES agent_payments(id),
          fee_cents INTEGER CHECK (fee_cents IS NULL OR fee_cents >= 0),
          net_cents INTEGER,
          review_reason TEXT NOT NULL DEFAULT '',
          shared_at TEXT,
          expires_at TEXT,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      // Stripe events already handled (dedupe of repeated deliveries). processed_at NULL: received, not finished.
      `CREATE TABLE IF NOT EXISTS agent_stripe_events (
          event_id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          livemode INTEGER NOT NULL CHECK (livemode IN (0, 1)),
          object_id TEXT NOT NULL DEFAULT '',
          outcome TEXT NOT NULL DEFAULT '',
          received_at TEXT NOT NULL,
          processed_at TEXT
        )`,
      // Last connection check of an external integration, per mode. key_fingerprint is a truncated hash, never the key.
      `CREATE TABLE IF NOT EXISTS agent_integration_checks (
          integration TEXT NOT NULL,
          mode TEXT NOT NULL,
          key_fingerprint TEXT NOT NULL,
          ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
          error_code TEXT NOT NULL DEFAULT '',
          checked_at TEXT NOT NULL,
          PRIMARY KEY (integration, mode)
        )`,
      `CREATE TABLE IF NOT EXISTS agent_expenses (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          order_id TEXT REFERENCES agent_orders(id),
          description TEXT NOT NULL,
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
          simulated INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0, 1)),
          incurred_on TEXT NOT NULL,
          created_by TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )`,
      // Historial de auditoria: solo lo escribe el servidor y es de solo anadir (triggers abajo).
      `CREATE TABLE IF NOT EXISTS agent_activity (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          actor TEXT NOT NULL CHECK (actor IN ('agent', 'owner', 'system')),
          actor_id TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL CHECK (source IN ('agent', 'server')),
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          result TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          evidence_text TEXT NOT NULL DEFAULT '',
          evidence_url TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_instructions (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          body TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
          created_by TEXT NOT NULL DEFAULT '',
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      `CREATE TABLE IF NOT EXISTS agent_interventions (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          entity_type TEXT,
          entity_id TEXT,
          message TEXT NOT NULL,
          urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'high')),
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
          resolution TEXT NOT NULL DEFAULT '',
          resolved_by TEXT NOT NULL DEFAULT '',
          resolved_at TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      `CREATE TRIGGER IF NOT EXISTS agent_activity_no_update BEFORE UPDATE ON agent_activity
        BEGIN SELECT RAISE(ABORT, 'agent_activity is append-only'); END`,
      `CREATE TRIGGER IF NOT EXISTS agent_activity_no_delete BEFORE DELETE ON agent_activity
        BEGIN SELECT RAISE(ABORT, 'agent_activity is append-only'); END`,
      // Printable document of each quote revision (JSON of exactly what the PDF shows), frozen on first view or on send.
      // A sent or historical quote always renders from here, never from the current (mutable) quote row.
      `CREATE TABLE IF NOT EXISTS agent_quote_documents (
          id TEXT PRIMARY KEY,
          quote_id TEXT NOT NULL REFERENCES agent_quotes(id),
          agent_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          number TEXT NOT NULL,
          content TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          environment TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (quote_id, revision)
        )`,
      `CREATE TRIGGER IF NOT EXISTS agent_quote_documents_no_update BEFORE UPDATE ON agent_quote_documents
        BEGIN SELECT RAISE(ABORT, 'agent_quote_documents is append-only'); END`,
      `CREATE TRIGGER IF NOT EXISTS agent_quote_documents_no_delete BEFORE DELETE ON agent_quote_documents
        BEGIN SELECT RAISE(ABORT, 'agent_quote_documents is append-only'); END`,
      // E-mail send attempts of a quote revision (S11): one row per attempt, recorded as 'sending' before calling the
      // provider and finalized afterwards (simulated, sent or failed). Rows are never deleted.
      `CREATE TABLE IF NOT EXISTS agent_quote_sends (
          id TEXT PRIMARY KEY,
          quote_id TEXT NOT NULL REFERENCES agent_quotes(id),
          agent_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          document_id TEXT NOT NULL DEFAULT '',
          mode TEXT NOT NULL CHECK (mode IN ('simulated', 'provider')),
          status TEXT NOT NULL CHECK (status IN ('sending', 'simulated', 'sent', 'failed')),
          recipient TEXT NOT NULL,
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          provider TEXT NOT NULL DEFAULT '',
          provider_message_id TEXT NOT NULL DEFAULT '',
          error TEXT NOT NULL DEFAULT '',
          retryable INTEGER NOT NULL DEFAULT 0 CHECK (retryable IN (0, 1)),
          idempotency_key TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      "CREATE INDEX IF NOT EXISTS agent_quote_sends_quote_id_idx ON agent_quote_sends(quote_id, revision)",
      // No duplicates: at most one attempt in flight or successful per quote revision (a failed one allows a retry).
      "CREATE UNIQUE INDEX IF NOT EXISTS agent_quote_sends_one_live_idx ON agent_quote_sends(quote_id, revision) WHERE status IN ('sending', 'simulated', 'sent')",
      `CREATE TRIGGER IF NOT EXISTS agent_quote_sends_no_delete BEFORE DELETE ON agent_quote_sends
        BEGIN SELECT RAISE(ABORT, 'agent_quote_sends keeps every attempt'); END`,
      // Un pedido no se cobra dos veces: como mucho un cobro confirmado por pedido.
      "CREATE UNIQUE INDEX IF NOT EXISTS agent_payments_one_confirmed_idx ON agent_payments(order_id) WHERE kind = 'payment' AND status = 'confirmed'",
      "CREATE INDEX IF NOT EXISTS agent_sessions_agent_id_idx ON agent_sessions(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_sessions_expires_at_idx ON agent_sessions(expires_at)",
      "CREATE INDEX IF NOT EXISTS agent_invitations_agent_id_idx ON agent_invitations(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_opportunities_agent_status_idx ON agent_opportunities(agent_id, status)",
      "CREATE INDEX IF NOT EXISTS agent_quotes_agent_id_idx ON agent_quotes(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_quotes_opportunity_id_idx ON agent_quotes(opportunity_id)",
      "CREATE INDEX IF NOT EXISTS agent_quote_approvals_quote_id_idx ON agent_quote_approvals(quote_id, revision)",
      "CREATE INDEX IF NOT EXISTS agent_orders_agent_id_idx ON agent_orders(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_deliveries_order_id_idx ON agent_deliveries(order_id)",
      "CREATE INDEX IF NOT EXISTS agent_payments_order_id_idx ON agent_payments(order_id)",
      "CREATE INDEX IF NOT EXISTS agent_payments_agent_id_idx ON agent_payments(agent_id)",
      // At most one live link per order: creating, open or processing.
      "CREATE UNIQUE INDEX IF NOT EXISTS agent_checkout_sessions_one_active_idx ON agent_checkout_sessions(order_id) WHERE status IN ('creating', 'open', 'processing')",
      "CREATE INDEX IF NOT EXISTS agent_checkout_sessions_order_id_idx ON agent_checkout_sessions(order_id)",
      "CREATE INDEX IF NOT EXISTS agent_checkout_sessions_payment_intent_idx ON agent_checkout_sessions(payment_intent_id)",
      "CREATE INDEX IF NOT EXISTS agent_expenses_agent_id_idx ON agent_expenses(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_activity_agent_created_idx ON agent_activity(agent_id, created_at)",
      "CREATE INDEX IF NOT EXISTS agent_activity_entity_idx ON agent_activity(entity_type, entity_id)",
      "CREATE INDEX IF NOT EXISTS agent_instructions_agent_id_idx ON agent_instructions(agent_id)",
      "CREATE INDEX IF NOT EXISTS agent_interventions_agent_status_idx ON agent_interventions(agent_id, status)",
    ], "write");

    // Pedidos reales y de prueba (D9): columna aditiva; los pedidos existentes quedan como reales (lado seguro).
    const orderColumns = await client.execute("PRAGMA table_info(agent_orders)");
    if (!orderColumns.rows.some((row) => String(row.name) === "sandbox")) {
      await client.execute("ALTER TABLE agent_orders ADD COLUMN sandbox INTEGER NOT NULL DEFAULT 0 CHECK (sandbox IN (0, 1))");
    }
    for (const statement of AGENT_ORDER_TRIGGERS) await client.execute(statement);

    // Commercial alias of an agent (e.g. Dot is shown as Vera): additive, '' = use display_name. Ids, handle and history stay.
    const agentColumns = await client.execute("PRAGMA table_info(agents)");
    if (!agentColumns.rows.some((row) => String(row.name) === "commercial_name")) {
      await client.execute("ALTER TABLE agents ADD COLUMN commercial_name TEXT NOT NULL DEFAULT ''");
    }

    // Commercial preferences (S12): JSON written by the owner; '{}' = defaults. Additive, existing rows untouched.
    const settingsColumns = await client.execute("PRAGMA table_info(agent_settings)");
    if (!settingsColumns.rows.some((row) => String(row.name) === "commercial_prefs")) {
      await client.execute("ALTER TABLE agent_settings ADD COLUMN commercial_prefs TEXT NOT NULL DEFAULT '{}'");
    }

    // Explicit extension of an order (S12): NULL = independent order, so every existing opportunity stays independent.
    // The application only stores roots of the same agent here (no chains, no cycles).
    const opportunityColumns = await client.execute("PRAGMA table_info(agent_opportunities)");
    if (!opportunityColumns.rows.some((row) => String(row.name) === "parent_opportunity_id")) {
      await client.execute("ALTER TABLE agent_opportunities ADD COLUMN parent_opportunity_id TEXT");
    }
    await client.execute("CREATE INDEX IF NOT EXISTS agent_opportunities_parent_idx ON agent_opportunities(parent_opportunity_id)");

    const paymentColumns = await client.execute("PRAGMA table_info(payments)");
    const hasPeriods = paymentColumns.rows.some((row) => String(row.name) === "periods");
    if (!hasPeriods) {
      await client.execute("ALTER TABLE payments ADD COLUMN periods INTEGER NOT NULL DEFAULT 1");
    }

    // Responsables del cliente: ids del equipo separados por coma ('' = sin asignar).
    const clientColumns = await client.execute("PRAGMA table_info(clients)");
    if (!clientColumns.rows.some((row) => String(row.name) === "owners")) {
      await client.execute("ALTER TABLE clients ADD COLUMN owners TEXT NOT NULL DEFAULT ''");
    }

    // Logo del cliente (data: URL sacada de su web).
    if (!clientColumns.rows.some((row) => String(row.name) === "logo")) {
      await client.execute("ALTER TABLE clients ADD COLUMN logo TEXT NOT NULL DEFAULT ''");
    }

    // Persona del equipo de cada usuario de la boveda (ve los clientes donde figura como responsable).
    // Se elige una vez; el indice unico impide que dos usuarios sean la misma persona.
    const vaultUserColumns = await client.execute("PRAGMA table_info(vault_users)");
    if (!vaultUserColumns.rows.some((row) => String(row.name) === "team_member")) {
      await client.execute("ALTER TABLE vault_users ADD COLUMN team_member TEXT");
    }
    await client.execute("CREATE UNIQUE INDEX IF NOT EXISTS vault_users_team_member_idx ON vault_users(team_member)");

    // Momento del desbloqueo: las sesiones previas quedan en 0 (nunca cuentan como recientes).
    const sessionColumns = await client.execute("PRAGMA table_info(vault_sessions)");
    if (!sessionColumns.rows.some((row) => String(row.name) === "created_at")) {
      await client.execute("ALTER TABLE vault_sessions ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
    }

    // Boveda por usuario: columnas nuevas en credentials (las legacy no se tocan).
    const credentialColumns = await client.execute("PRAGMA table_info(credentials)");
    const existing = new Set(credentialColumns.rows.map((row) => String(row.name)));
    const additions: Array<[string, string]> = [
      ["user_id", "TEXT"],
      ["payload", "TEXT"],
      ["payload_iv", "TEXT"],
      ["payload_version", "INTEGER"],
    ];
    for (const [column, type] of additions) {
      if (!existing.has(column)) {
        await client.execute(`ALTER TABLE credentials ADD COLUMN ${column} ${type}`);
      }
    }
    await client.execute("CREATE INDEX IF NOT EXISTS credentials_user_id_idx ON credentials(user_id)");
  })();

  await schemaPromise;
  return client;
}
