import type { CSSProperties } from "react";
import { Bot, BriefcaseBusiness, KeyRound, ShoppingBasket, Users, Wallet } from "lucide-react";

export type AppSection = "clients" | "passwords" | "finances" | "shopping" | "autonomo" | "agents";

interface SectionSwitcherProps {
  activeSection: AppSection;
  onChange: (section: AppSection) => void;
}

const options = [
  { id: "clients" as const, label: "Clientes", icon: Users },
  { id: "passwords" as const, label: "Contraseñas", icon: KeyRound },
  { id: "finances" as const, label: "Gastos", icon: Wallet },
  { id: "shopping" as const, label: "Súper", icon: ShoppingBasket },
  { id: "autonomo" as const, label: "Autónomo", icon: BriefcaseBusiness },
  { id: "agents" as const, label: "Agentes", icon: Bot },
];

const activeColors: Record<AppSection, string> = {
  clients: "bg-[#c9f568] shadow-[0_7px_18px_rgba(201,245,104,0.3)]",
  passwords: "bg-[var(--ink)] shadow-[0_7px_18px_rgba(23,25,23,0.22)]",
  finances: "bg-[#ffb26b] shadow-[0_7px_18px_rgba(255,140,50,0.28)]",
  shopping: "bg-[#a7e8bd] shadow-[0_7px_18px_rgba(90,190,130,0.28)]",
  autonomo: "bg-[#8fd3ff] shadow-[0_7px_18px_rgba(80,170,230,0.28)]",
  agents: "bg-[#cdbbff] shadow-[0_7px_18px_rgba(140,110,230,0.28)]",
};

const activeText: Record<AppSection, string> = {
  clients: "text-[#171917]",
  passwords: "text-[var(--paper)]",
  finances: "text-[#171917]",
  shopping: "text-[#171917]",
  autonomo: "text-[#171917]",
  agents: "text-[#171917]",
};

/** Ancho de cada seccion en escritorio: con cinco da los 760 px de siempre. */
const SECTION_WIDTH_PX = 152;
/** En movil caben cinco por fila; con mas, se reparten en dos filas. */
const MOBILE_MAX_PER_ROW = 5;

/**
 * Posicion de la pastilla activa calculada a partir del numero de secciones (sin anchos ni posiciones
 * fijos). Las variables CSS alimentan la rejilla y la pastilla; en movil (< sm) pueden ser dos filas.
 */
function layoutVars(count: number, index: number): CSSProperties {
  const mobileColumns = count > MOBILE_MAX_PER_ROW ? Math.ceil(count / 2) : count;
  return {
    maxWidth: `${count * SECTION_WIDTH_PX}px`,
    "--sw-cols": count,
    "--sw-col": index,
    "--sw-cols-m": mobileColumns,
    "--sw-rows-m": Math.ceil(count / mobileColumns),
    "--sw-col-m": index % mobileColumns,
    "--sw-row-m": Math.floor(index / mobileColumns),
  } as CSSProperties;
}

export function SectionSwitcher({ activeSection, onChange }: SectionSwitcherProps) {
  const activeIndex = Math.max(0, options.findIndex((option) => option.id === activeSection));

  return (
    <nav
      aria-label="Secciones del panel"
      style={layoutVars(options.length, activeIndex)}
      className="relative mx-auto grid min-h-[58px] w-full grid-cols-[repeat(var(--sw-cols-m),minmax(0,1fr))] rounded-[24px] border border-[var(--line)] bg-[var(--surface-muted)]/85 p-1.5 shadow-[inset_0_1px_1px_rgba(255,255,255,0.85),0_10px_28px_rgba(23,25,23,0.08)] backdrop-blur-xl sm:grid-cols-[repeat(var(--sw-cols),minmax(0,1fr))] sm:rounded-full"
    >
      <span
        aria-hidden="true"
        className={`absolute left-1.5 top-1.5 h-[calc((100%-12px)/var(--sw-rows-m))] w-[calc((100%-12px)/var(--sw-cols-m))] translate-x-[calc(var(--sw-col-m)*100%)] translate-y-[calc(var(--sw-row-m)*100%)] rounded-[18px] transition-[transform,background-color,box-shadow] duration-300 ease-out sm:h-[calc(100%-12px)] sm:w-[calc((100%-12px)/var(--sw-cols))] sm:translate-x-[calc(var(--sw-col)*100%)] sm:translate-y-0 sm:rounded-full ${activeColors[activeSection]}`}
      />

      {options.map(({ id, label, icon: Icon }) => {
        const isActive = activeSection === id;

        return (
          <button
            key={id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(id)}
            className={`relative z-10 flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[18px] px-0.5 text-[10.5px] leading-tight sm:min-h-11 sm:rounded-full sm:text-xs lg:flex-row lg:gap-2 font-extrabold lg:px-3 lg:text-sm transition-colors duration-300 active:scale-[0.98] ${
              isActive ? activeText[id] : "text-[var(--ink)]"
            }`}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={2.2} />
            {label}
          </button>
        );
      })}
    </nav>
  );
}
