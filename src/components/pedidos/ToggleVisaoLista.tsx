import { cn } from "@/lib/utils";
import type { VisaoLista } from "@/lib/pedidos/listaEnxuta";

/** B2C-TELA-ENXUTA: "Em andamento | Histórico" — o histórico não é fila. */
export function ToggleVisaoLista({ valor, onChange, andamento, historico }: {
  valor: VisaoLista;
  onChange: (v: VisaoLista) => void;
  andamento?: number | null;
  historico?: number | null;
}) {
  const opcoes: { v: VisaoLista; rotulo: string; n?: number | null }[] = [
    { v: "andamento", rotulo: "Em andamento", n: andamento },
    { v: "historico", rotulo: "Histórico", n: historico },
  ];
  return (
    <div role="group" aria-label="Visão da lista" className="inline-flex rounded-md border border-border bg-card p-0.5">
      {opcoes.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={valor === o.v}
          onClick={() => onChange(o.v)}
          className={cn(
            "rounded px-3 py-1 text-xs font-medium transition-colors",
            valor === o.v ? "bg-gold-soft text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.rotulo}{o.n != null && <span className="ml-1 tabular-nums text-muted-foreground">({o.n})</span>}
        </button>
      ))}
    </div>
  );
}
