import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useReservasCentro } from "@/hooks/estoque/useCentralEstoque";
import { formatError } from "@/lib/format-error";

const fmt = (v: number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 }));

/** RESERV-DRILL: quais pedidos formam o "Reserv." do SKU neste CD (vw_estoque_reserva_detalhe). */
export function ReservasDoCentro({ sku, centro, total }: { sku: string; centro: string; total: string }) {
  const [aberto, setAberto] = useState(false);
  const q = useReservasCentro(sku, centro, aberto);
  const linhas = q.data ?? [];
  const soma = linhas.reduce((a, r) => a + Number(r.quantidade ?? 0), 0);
  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <button type="button" className="tabular-nums underline decoration-dotted underline-offset-2 hover:text-foreground" title="Ver pedidos que reservam">
          {total}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0 text-xs">
        <div className="border-b px-3 py-2 font-medium">Reservas em {centro}</div>
        {q.isLoading ? (
          <div className="flex items-center gap-2 px-3 py-4 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</div>
        ) : q.error ? (
          <p className="px-3 py-4 text-destructive">{formatError(q.error)}</p>
        ) : linhas.length === 0 ? (
          <p className="px-3 py-4 text-muted-foreground">Nenhum pedido reservando agora.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full">
              <thead className="text-muted-foreground">
                <tr><th className="px-3 py-1.5 text-left font-normal">Pedido</th><th className="px-2 text-left font-normal">Canal</th><th className="px-2 text-left font-normal">Estágio</th><th className="px-3 text-right font-normal">Qtd</th></tr>
              </thead>
              <tbody>
                {linhas.map((r, i) => (
                  <tr key={`${r.pedido_id ?? r.shopify_id}-${i}`} className="border-t">
                    <td className="px-3 py-1.5">
                      {r.pedido_id ? <Link to={`/pedidos/${r.pedido_id}`} className="text-primary hover:underline">{r.id_externo ?? "—"}</Link> : <span title="Pedido da loja ainda sem pagamento">{r.id_externo ?? "—"}</span>}
                    </td>
                    <td className="px-2">{r.canal ?? "—"}</td>
                    <td className="px-2">{r.estagio ?? "—"}</td>
                    <td className="px-3 text-right tabular-nums">{fmt(r.quantidade)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-between border-t px-3 py-2 font-medium"><span>Total</span><span className="tabular-nums">{fmt(soma)}</span></div>
      </PopoverContent>
    </Popover>
  );
}
