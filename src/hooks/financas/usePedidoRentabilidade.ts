import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface PedidoRentabilidade {
  pedido_id: string;
  id_externo: string | null;
  canal: string | null;
  origem: string | null;
  marketplace: string | null;
  cd_id: string | null;
  cd: string | null;
  modal: string | null;
  executor: string | null;
  data_pedido: string | null;
  mes: string | null;
  cliente: string | null;
  frete_tipo: string | null;
  receita_fonte: string | null;
  receita_produto: number | null;
  frete_cobrado: number | null;
  icms: number | null;
  cmv: number | null;
  frete_real: number | null;
  frete_fonte: string | null;
  taxa_pagamento: number | null;
  taxa_fonte: string | null;
  comissao_representante: number | null;
  margem_contribuicao: number | null;
  margem_pct: number | null;
  margem_frete: number | null;
  completo: boolean | null;
  pendencias: string[] | null;
}

export function usePedidoRentabilidadeMes(mes: string) {
  return useQuery<PedidoRentabilidade[]>({
    queryKey: ["vw_pedido_rentabilidade", "mes", mes],
    enabled: !!mes,
    queryFn: async () => {
      const out: PedidoRentabilidade[] = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await (supabase as any)
          .from("vw_pedido_rentabilidade").select("*").eq("mes", mes)
          .order("data_pedido", { ascending: false }).range(de, de + 999);
        if (error) throw error;
        out.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return out;
    },
  });
}

export function usePedidoRentabilidade(pedidoId: string | undefined) {
  return useQuery<PedidoRentabilidade | null>({
    queryKey: ["vw_pedido_rentabilidade", "pedido", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("vw_pedido_rentabilidade").select("*").eq("pedido_id", pedidoId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });
}
