import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { PermissoesEdicaoVD } from "@/lib/pedidos/janelaEdicaoVD";

/** Janela de edição de um pedido (fonte única: fn_vd_permissoes_edicao). */
export function useJanelaEdicaoVD(pedidoId: string | null | undefined) {
  return useQuery({
    queryKey: ["venda-direta", "janela-edicao", pedidoId],
    enabled: !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<PermissoesEdicaoVD> => {
      const { data, error } = await (supabase as any).rpc("fn_vd_permissoes_edicao", { p_pedido_id: pedidoId });
      if (error) throw error;
      return data as PermissoesEdicaoVD;
    },
  });
}

/** Janela de edição dos pedidos visíveis na lista, numa chamada só. */
export function useJanelasEdicaoVD(ids: string[]) {
  const chave = [...ids].sort();
  return useQuery({
    queryKey: ["venda-direta", "janela-edicao-lote", chave],
    enabled: chave.length > 0,
    queryFn: async (): Promise<Map<string, PermissoesEdicaoVD>> => {
      const { data, error } = await (supabase as any).rpc("fn_vd_permissoes_edicao_lote", { p_ids: chave });
      if (error) throw error;
      return new Map(((data ?? []) as { pedido_id: string; permissoes: PermissoesEdicaoVD }[]).map((r) => [r.pedido_id, r.permissoes]));
    },
  });
}

/** Janela no contexto SNCF (entrega e instrução até o despacho): fn_vd_permissoes_edicao_contexto. */
export function useJanelaEdicaoSncfVD(pedidoId: string | null | undefined) {
  return useQuery({
    queryKey: ["venda-direta", "janela-edicao-sncf", pedidoId],
    enabled: !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<PermissoesEdicaoVD> => {
      const { data, error } = await (supabase as any).rpc("fn_vd_permissoes_edicao_contexto", { p_pedido_id: pedidoId, p_contexto: "sncf" });
      if (error) throw error;
      return data as PermissoesEdicaoVD;
    },
  });
}

export function useJanelasEdicaoSncfVD(ids: string[]) {
  const chave = [...ids].sort();
  return useQuery({
    queryKey: ["venda-direta", "janela-edicao-sncf-lote", chave],
    enabled: chave.length > 0,
    queryFn: async (): Promise<Map<string, PermissoesEdicaoVD>> => {
      const { data, error } = await (supabase as any).rpc("fn_vd_permissoes_edicao_lote_contexto", { p_ids: chave, p_contexto: "sncf" });
      if (error) throw error;
      return new Map(((data ?? []) as { pedido_id: string; permissoes: PermissoesEdicaoVD }[]).map((r) => [r.pedido_id, r.permissoes]));
    },
  });
}
