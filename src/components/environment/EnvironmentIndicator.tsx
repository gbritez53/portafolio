import { BadgeCheck, FlaskConical, SquareTerminal, TriangleAlert, type LucideIcon } from "lucide-react";
import { ENVIRONMENT_INDICATOR, toDeploymentName, type DeploymentName } from "@/lib/environment";

const STYLES: Record<DeploymentName, { className: string; Icon: LucideIcon; detailClass: string }> = {
  // Production stays discreet; the other three must be impossible to miss.
  production: {
    className: "border-[var(--success-border)] bg-[var(--surface)] text-[var(--success-text)]",
    Icon: BadgeCheck,
    detailClass: "sr-only md:not-sr-only md:font-semibold md:text-[var(--muted-strong)]",
  },
  preview: {
    className: "border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning-text)] shadow-sm",
    Icon: FlaskConical,
    detailClass: "sr-only sm:not-sr-only sm:font-semibold",
  },
  development: {
    className: "border-[var(--info-border)] bg-[var(--info-soft)] text-[var(--info-text)] shadow-sm",
    Icon: SquareTerminal,
    detailClass: "sr-only sm:not-sr-only sm:font-semibold",
  },
  unknown: {
    className: "border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)] shadow-sm",
    Icon: TriangleAlert,
    detailClass: "sr-only sm:not-sr-only sm:font-semibold",
  },
};

/**
 * Permanent environment indicator for /admin and /dot. The value comes from the server (the Astro page renders it
 * from currentEnvironment()); anything unexpected shows as an unverified environment, never as Production.
 * The texts are real DOM text so a browser agent can read them; the colour and icon only repeat them.
 */
export function EnvironmentIndicator({ environment, className = "" }: { environment: unknown; className?: string }) {
  const name = toDeploymentName(environment);
  const { title, detail } = ENVIRONMENT_INDICATOR[name];
  const style = STYLES[name];
  return (
    <p
      id="entorno-indicador"
      data-testid="environment-indicator"
      data-environment={name}
      className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-xs ${style.className} ${className}`}
    >
      <style.Icon aria-hidden className="size-4 shrink-0" />
      <span className="font-extrabold tracking-[0.08em]">{title}</span>
      <span className={`truncate ${style.detailClass}`}>{detail}</span>
    </p>
  );
}
