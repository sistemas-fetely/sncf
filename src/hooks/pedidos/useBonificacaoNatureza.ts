import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { InfoBonificacao } from "@/lib/pedidos/tagBonificado";

/** Só pedidos bonificados voltam (natureza null = sem concessão → tag neutra). Uma chamada por lista (sem N+1): natureza e motivo de maior custo por pedido bonificado. */
export function useBonificacaoNatureza(ids: string[]) {
  const chave = [...new Set(ids)].sort();
  return useQuery({
    queryKey: ["bonificacao-natureza", chave],
    enabled: chave.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_bonificacao_natureza_pedidos", { p_ids: chave });
      if (error) throw new Error(`Natureza da bonificação: ${error.message}`);
      const m = new Map<string, InfoBonificacao>();
      for (const r of (data ?? []) as { pedido_id: string; natureza: string | null; motivo_nome: string | null }[]) m.set(r.pedido_id, r);
      return m;
    },
  });
}
