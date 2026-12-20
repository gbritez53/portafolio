// Payment pieces of the owner panel: the open/copy actions of a payable Stripe link and the origin of a payment.
// Opening or copying a link is local to the browser: no request is made and nothing changes on the server.
import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, FlaskConical } from "lucide-react";
import { Badge, smallButtonClass, type Tone } from "@/components/agents/ui";
import { copyText } from "@/components/passwords/CopyButton";
import { PAYMENT_ORIGIN_LABELS, type PaymentOrigin } from "@/lib/agents/payment-origin";
import { safeStripeCheckoutUrl } from "@/lib/agents-admin/stripe";

const COPIED_MS = 2_000;

/** Copies the link only when it is still a valid Stripe URL. Returns false (and copies nothing) otherwise. */
export async function copyPaymentLink(url: string, write: (value: string) => Promise<void> = copyText): Promise<boolean> {
  const safe = safeStripeCheckoutUrl(url);
  if (!safe) return false;
  await write(safe);
  return true;
}

/**
 * «Abrir enlace de pago» and «Copiar enlace de pago» for one payable link. `url` must come from
 * adminPaymentLinkUrl, which already checked the state, the order and the URL. Test-mode links say so on the buttons.
 */
export function PaymentLinkActions({ url, livemode, onToast }: { url: string; livemode: boolean; onToast: (message: string) => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const suffix = livemode ? "" : " de prueba";

  const copy = async () => {
    try {
      if (!(await copyPaymentLink(url))) return onToast("Este enlace no es una URL válida de Stripe");
      setCopied(true);
      onToast(livemode ? "Enlace de pago copiado" : "Enlace de pago de prueba copiado");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      onToast("No se pudo copiar el enlace");
    }
  };

  return (
    <div className="mt-3 space-y-2" data-testid="payment-link-actions">
      {!livemode && (
        <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--muted-strong)]">
          <FlaskConical aria-hidden="true" className="size-3.5" /> Stripe Sandbox: operación de prueba, sin cobro real.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={smallButtonClass}>
          <ExternalLink aria-hidden="true" className="size-4" /> Abrir enlace de pago{suffix}
          <span className="sr-only"> (se abre en una pestaña nueva)</span>
        </a>
        <button type="button" onClick={() => void copy()} className={`${smallButtonClass} ${copied ? "text-[var(--success-text)]" : ""}`}>
          {copied ? <Check aria-hidden="true" className="size-4" strokeWidth={2.8} /> : <Copy aria-hidden="true" className="size-4" />}
          {copied ? "Enlace copiado" : `Copiar enlace de pago${suffix}`}
        </button>
        <span role="status" className="sr-only">{copied ? "Enlace copiado" : ""}</span>
      </div>
    </div>
  );
}

const ORIGIN_TONES: Record<PaymentOrigin, Tone> = {
  stripe_live: "success",
  stripe_test: "simulated",
  internal_simulation: "simulated",
  manual: "success",
};

export function PaymentOriginBadge({ origin }: { origin: PaymentOrigin }) {
  const test = origin === "stripe_test" || origin === "internal_simulation";
  return (
    <Badge tone={ORIGIN_TONES[origin]}>
      {test && <FlaskConical aria-hidden="true" className="size-3.5" />} {PAYMENT_ORIGIN_LABELS[origin]}
    </Badge>
  );
}
