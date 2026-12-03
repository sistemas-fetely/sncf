import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatBRL } from "@/lib/format-currency";

/** Corridas (Lalamove etc.) vinculadas ao pedido, com o valor rateado. */
export function CorridasDoPedido({ pedidoId }: { pedidoId: string | undefined }) {
  const q = useQuery({
    queryKey: ["pedido-corridas", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("transportadora_corrida_pedido")
        .select("valor_rateado, criterio, corrida:transportadora_corrida(id, codigo_externo, criada_em, veiculo, distancia_km, valor_total, status)")
        .eq("pedido_id", pedidoId);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  if (q.error) return <p className="text-xs text-destructive">Erro ao carregar corridas: {(q.error as Error).message}</p>;
  if (!q.data?.length) return null;
  return (
    <div className="space-y-1 pt-2">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Corridas vinculadas</p>
      {q.data.map((v) => (
        <div key={v.corrida.id} className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            {new Date(v.corrida.criada_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} · #{v.corrida.codigo_externo}
            {v.corrida.veiculo ? ` · ${v.corrida.veiculo}` : ""}{v.corrida.distancia_km != null ? ` · ${Number(v.corrida.distancia_km).toLocaleString("pt-BR")} km` : ""}
          </span>
          <span className="tabular-nums">{formatBRL(Number(v.valor_rateado))}{Number(v.valor_rateado) !== Number(v.corrida.valor_total) && <span className="text-muted-foreground"> de {formatBRL(Number(v.corrida.valor_total))}</span>}</span>
        </div>
      ))}
    </div>
  );
}
