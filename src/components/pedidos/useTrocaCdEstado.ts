import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { EstadoTrocaCd } from "@/lib/pedidos/trocaCd";

export const chaveTrocaCdEstado = (pedidoId: string) => ["pedido-troca-cd-estado", pedidoId] as const;

/** A RPC do banco decide se a troca pode acontecer, inclusive depois da descida. */
export function useTrocaCdEstado(pedidoId: string | null | undefined, ativo = true) {
  return useQuery({
    queryKey: chaveTrocaCdEstado(pedidoId ?? "sem-pedido"),
    enabled: ativo && !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<EstadoTrocaCd> => {
      const { data, error } = await supabase.rpc("fn_pedido_troca_cd_estado" as never, { p_pedido_id: pedidoId } as never);
      if (error) throw error;
      if (!data) throw new Error("O banco não retornou o estado da troca de CD.");
      const estado = data as unknown as EstadoTrocaCd;
      return { ...estado, destinos: estado.destinos ?? [], troca: estado.troca ?? null };
    },
  });
}
