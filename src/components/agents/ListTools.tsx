import { useId, type ReactNode } from "react";
import { FilterX } from "lucide-react";
import { SearchField } from "@/components/agents/compact";
import { smallButtonClass } from "@/components/agents/ui";
import { Select } from "@/components/finances/FinanceDialog";

export function ListTools({ search, setSearch, label, placeholder, filtered, visible, total, onReset, children }: {
  search: string;
  setSearch: (value: string) => void;
  label: string;
  placeholder: string;
  filtered: boolean;
  visible: number;
  total: number;
  onReset: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 space-y-2">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:gap-3">
        <div className="min-w-0 flex-1">
          <p aria-hidden="true" className="mb-1 text-xs font-bold text-[var(--muted-strong)]">{label}</p>
          <SearchField label={label} value={search} onChange={setSearch} placeholder={placeholder} />
        </div>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2 lg:flex lg:[&>div]:max-w-64">
          {children}
        </div>
      </div>
      {(filtered || search.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--muted-strong)]">
          <span role="status">{visible} de {total} resultados</span>
          <button type="button" className={smallButtonClass} onClick={() => { setSearch(""); onReset(); }}>
            <FilterX aria-hidden="true" className="size-4" /> Quitar filtros
          </button>
        </div>
      )}
    </div>
  );
}

export function ListFilter<T extends string>({ label, value, onChange, options }: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ id: T; label: string; count?: number }>;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-bold text-[var(--muted-strong)]">{label}</label>
      <Select id={id} value={value} onChange={(event) => onChange(event.target.value as T)} className="!min-h-11 !rounded-full">
        {options.map((item) => (
          <option key={item.id} value={item.id}>{item.label}{item.count !== undefined ? ` (${item.count})` : ""}</option>
        ))}
      </Select>
    </div>
  );
}
