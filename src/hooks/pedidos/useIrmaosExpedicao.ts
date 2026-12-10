import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { GrupoIrmaos } from "@/lib/pedidos/irmaosExpedicao";

export const CHAVE_IRMAOS_EXPEDICAO = ["pedido-irmaos-expedicao"] as const;

/** Irmãos de expedição dos pedidos informados, numa leitura em lote. */
export function useIrmaosExpedicao(pedidoIds: string[]) {
  const ids = [...new Set(pedidoIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: [...CHAVE_IRMAOS_EXPEDICAO, ids],
    enabled: ids.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const mapa = new Map<string, GrupoIrmaos>();
      for (let i = 0; i < ids.length; i += 150) {
        const { data, error } = await supabase.from("vw_pedido_irmao_expedicao" as never)
          .select("pedido_id, chave_grupo, qtd_irmaos, irmaos, junto_com_guia_id, junto_com_guia_externo")
          .in("pedido_id", ids.slice(i, i + 150));
        if (error) throw new Error(`ler pedidos da mesma cliente: ${error.message}`);
        for (const g of (data ?? []) as unknown as GrupoIrmaos[]) mapa.set(g.pedido_id, g);
      }
      return mapa;
    },
  });
}

/** CD de um irmão que já tem CD escolhido (sugestão; a escolha é humana). */
export function useIrmaoCd(pedidoId: string | null, enabled = true) {
  return useQuery({
    queryKey: [...CHAVE_IRMAOS_EXPEDICAO, "cd", pedidoId],
    enabled: !!pedidoId && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_pedido_irmao_cd" as never, { p_pedido_id: pedidoId } as never);
      if (error) throw new Error(`ler CD do pedido irmão: ${error.message}`);
      return (data ?? null) as unknown as { cd_codigo: string | null; id_externo: string | null; pedido_id: string | null } | null;
    },
  });
}
