import { useState, type FormEvent } from "react";
import { KeyRound, LogIn, Ticket } from "lucide-react";
import { accessErrorMessage, type DotSession } from "@/hooks/useDotSession";
import { cardClass, Field, FormFeedback, inputClass, primaryButtonClass } from "@/components/dot/ui";
import { EnvironmentIndicator } from "@/components/environment/EnvironmentIndicator";

const PASSPHRASE_MIN = 16;
const PASSPHRASE_MAX = 256;

/** Acceso de Dot: canjear la invitacion de un solo uso (primera vez) e iniciar sesion con identificador + frase. */
export function DotAccess({ session, environment }: { session: DotSession; environment?: string }) {
  const [handle, setHandle] = useState("dot");
  const [passphrase, setPassphrase] = useState("");
  const [loginPending, setLoginPending] = useState(false);
  const [loginError, setLoginError] = useState("");

  const [code, setCode] = useState("");
  const [newPassphrase, setNewPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [redeemPending, setRedeemPending] = useState(false);
  const [redeemError, setRedeemError] = useState("");
  const [redeemSuccess, setRedeemSuccess] = useState("");

  async function onLogin(event: FormEvent) {
    event.preventDefault();
    if (!handle.trim() || !passphrase) {
      setLoginError("Escribe el identificador del agente y su frase de acceso.");
      return;
    }
    setLoginPending(true);
    setLoginError("");
    try {
      await session.login(handle.trim().toLowerCase(), passphrase);
    } catch (reason) {
      setLoginError(accessErrorMessage(reason));
    } finally {
      setPassphrase("");
      setLoginPending(false);
    }
  }

  async function onRedeem(event: FormEvent) {
    event.preventDefault();
    setRedeemSuccess("");
    if (!code.trim()) return setRedeemError("Escribe el código de invitación que te dio Gabriel.");
    if (newPassphrase.length < PASSPHRASE_MIN) return setRedeemError(`La frase de acceso debe tener al menos ${PASSPHRASE_MIN} caracteres.`);
    if (newPassphrase.length > PASSPHRASE_MAX) return setRedeemError(`La frase de acceso no puede superar ${PASSPHRASE_MAX} caracteres.`);
    if (newPassphrase !== confirmPassphrase) return setRedeemError("Las dos frases de acceso no coinciden.");
    setRedeemPending(true);
    setRedeemError("");
    try {
      const redeemedHandle = await session.redeem(code.trim(), newPassphrase);
      setHandle(redeemedHandle);
      setRedeemSuccess(`Invitación canjeada. Ahora inicia sesión con el identificador «${redeemedHandle}» y la frase de acceso que acabas de elegir.`);
      setCode("");
    } catch (reason) {
      setRedeemError(accessErrorMessage(reason));
    } finally {
      setNewPassphrase("");
      setConfirmPassphrase("");
      setRedeemPending(false);
    }
  }

  return (
    <main id="dot-acceso" className="mx-auto grid min-h-screen w-full max-w-5xl content-center gap-6 px-4 py-10">
      <header>
        <EnvironmentIndicator environment={environment} className="mb-3" />
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[var(--muted-strong)]">Diseño Creativo · Espacio de trabajo</p>
        <h1 className="mt-1 font-[var(--font-display)] text-3xl font-bold tracking-tight text-[var(--ink)] sm:text-4xl">Acceso de Dot</h1>
        <p className="mt-2 max-w-2xl text-sm font-semibold text-[var(--muted-strong)]">
          Este acceso es independiente del panel de Gabriel. No uses aquí ninguna contraseña del panel ni de la bóveda.
        </p>
      </header>

      {session.error && <FormFeedback id="dot-sesion" error={session.error} success="" />}

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="dot-login-titulo" className={cardClass}>
          <h2 id="dot-login-titulo" className="flex items-center gap-2 text-lg font-extrabold text-[var(--ink)]">
            <LogIn aria-hidden className="size-5" /> Iniciar sesión
          </h2>
          <form id="dot-login-form" method="post" onSubmit={onLogin} className="mt-4 space-y-4">
            <Field id="dot-login-handle" label="Identificador del agente">
              <input id="dot-login-handle" name="handle" value={handle} onChange={(event) => setHandle(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={40} className={inputClass} />
            </Field>
            <Field id="dot-login-passphrase" label="Frase de acceso">
              <input id="dot-login-passphrase" name="passphrase" type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} autoComplete="current-password" required maxLength={PASSPHRASE_MAX} className={inputClass} />
            </Field>
            <FormFeedback id="dot-login" error={loginError} success="" />
            <button id="dot-login-submit" type="submit" disabled={loginPending} className={`${primaryButtonClass} w-full`}>
              <KeyRound aria-hidden className="size-4" /> {loginPending ? "Comprobando…" : "Iniciar sesión"}
            </button>
          </form>
        </section>

        <section aria-labelledby="dot-invitacion-titulo" className={cardClass}>
          <h2 id="dot-invitacion-titulo" className="flex items-center gap-2 text-lg font-extrabold text-[var(--ink)]">
            <Ticket aria-hidden className="size-5" /> Primera vez: canjear invitación
          </h2>
          <p className="mt-1 text-sm font-semibold text-[var(--muted-strong)]">
            Gabriel genera un código de un solo uso que caduca en 24 horas. Escríbelo aquí y elige tu frase de acceso (mínimo {PASSPHRASE_MIN} caracteres).
          </p>
          <form id="dot-invitation-form" method="post" onSubmit={onRedeem} className="mt-4 space-y-4">
            <Field id="dot-invitation-code" label="Código de invitación">
              <input id="dot-invitation-code" name="code" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required className={`${inputClass} font-mono`} />
            </Field>
            <Field id="dot-invitation-passphrase" label="Nueva frase de acceso" hint={`Entre ${PASSPHRASE_MIN} y ${PASSPHRASE_MAX} caracteres. Guárdala en un lugar seguro: no se puede recuperar.`}>
              <input id="dot-invitation-passphrase" name="new-passphrase" type="password" value={newPassphrase} onChange={(event) => setNewPassphrase(event.target.value)} autoComplete="new-password" required minLength={PASSPHRASE_MIN} maxLength={PASSPHRASE_MAX} aria-describedby="dot-invitation-passphrase-ayuda" className={inputClass} />
            </Field>
            <Field id="dot-invitation-passphrase-confirm" label="Repite la frase de acceso">
              <input id="dot-invitation-passphrase-confirm" name="confirm-passphrase" type="password" value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} autoComplete="new-password" required minLength={PASSPHRASE_MIN} maxLength={PASSPHRASE_MAX} className={inputClass} />
            </Field>
            <FormFeedback id="dot-invitation" error={redeemError} success={redeemSuccess} />
            <button id="dot-invitation-submit" type="submit" disabled={redeemPending} className={`${primaryButtonClass} w-full`}>
              {redeemPending ? "Canjeando…" : "Canjear invitación y guardar frase"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
