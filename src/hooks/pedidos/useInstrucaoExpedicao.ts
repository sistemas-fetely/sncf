import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { instrucoesPorPedido, type JanelaInstrucao } from "@/lib/pedidos/instrucaoJanela";

/** Instrução + janela de um pedido (fail-loud). */
export function useInstrucaoPedido(pedidoId: string | null | undefined) {
  return useQuery({
    queryKey: ["pedido", pedidoId, "instrucao-expedicao"],
    enabled: !!pedidoId,
    queryFn: async () => {
      const [p, j] = await Promise.all([
        supabase.from("pedidos").select("id, instrucao_expedicao, instrucao_expedicao_lida_em").eq("id", pedidoId!).single(),
        supabase.rpc("fn_pedido_instrucao_janela", { p_pedido_id: pedidoId! }),
      ]);
      if (p.error) throw new Error(formatError(p.error));
      if (j.error) throw new Error(formatError(j.error));
      return { pedido: p.data, janela: j.data as unknown as JanelaInstrucao };
    },
  });
}

/** Instruções dos pedidos visíveis numa lista, em lote. */
export function useInstrucoesLista(ids: string[]) {
  const lista = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["pedidos-instrucao-lista", lista],
    enabled: lista.length > 0,
    queryFn: async () => {
      const linhas: { id: string; instrucao_expedicao: string | null }[] = [];
      for (let i = 0; i < lista.length; i += 150) {
        const { data, error } = await supabase.from("pedidos").select("id, instrucao_expedicao")
          .in("id", lista.slice(i, i + 150)).not("instrucao_expedicao", "is", null);
        if (error) throw new Error(`ler instruções para expedição: ${formatError(error)}`);
        linhas.push(...(data ?? []));
      }
      return instrucoesPorPedido(linhas);
    },
  });
}
