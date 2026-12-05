/**
 * Vendas Safrapay sem pedido — camada de dados da fila em Órfãos.
 * O banco decide vínculo, D+1 e sugestão (fn_safrapay_vendas_orfas); a tela só desenha.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";

export const QK_VENDAS_SAFRAPAY_ORFAS = "safrapay-vendas-orfas";

export interface CandidatoVendaSafrapay {
  tipo: "pedido" | "titulo";
  pedido_id: string | null;
  titulo_id: string | null;
  rotulo: string;
  cliente: string | null;
  valor: number;
}
export interface VendaSafrapayOrfa {
  nsu: string;
  data_hora: string;
  data_venda: string;
  dias_em_aberto: number;
  modalidade: string | null;
  produto: string | null;
  parcelas: number | null;
  valor_bruto: number;
  valor_liquido: number | null;
  terminal: string | null;
  autorizacao: string | null;
  n_candidatos: number;
  candidatos: CandidatoVendaSafrapay[];
  links_ambiguos: { link_id: string; pedido: string | null; pago_em: string; valor: number }[];
}
export interface DestinoVendaSafrapay extends CandidatoVendaSafrapay { documento: string | null; estagio: string | null }

const rpc = (nome: string, args?: Record<string, unknown>) => (supabase as any).rpc(nome, args);

export function useVendasSafrapayOrfas(enabled = true) {
  return useQuery({
    queryKey: [QK_VENDAS_SAFRAPAY_ORFAS],
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<VendaSafrapayOrfa[]> => {
      const { data, error } = await rpc("fn_safrapay_vendas_orfas");
      if (error) throw error;
      return (data ?? []) as VendaSafrapayOrfa[];
    },
  });
}

export function useBuscarDestinoVendaSafrapay(termo: string) {
  const t = termo.trim();
  return useQuery({
    queryKey: ["safrapay-venda-destino", t],
    enabled: t.length >= 2,
    queryFn: async (): Promise<DestinoVendaSafrapay[]> => {
      const { data, error } = await rpc("fn_safrapay_venda_buscar_destino", { p_termo: t });
      if (error) throw error;
      return (data ?? []) as DestinoVendaSafrapay[];
    },
  });
}

export function useAtribuirVendaSafrapay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: { nsu: string; pedido_id: string | null; titulo_id: string | null }) => {
      const { data, error } = await rpc("fn_safrapay_venda_atribuir", {
        p_nsu: i.nsu, p_pedido_id: i.titulo_id ? null : i.pedido_id, p_titulo_id: i.titulo_id,
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro || "O banco recusou a atribuição desta venda.");
      return data;
    },
    onSuccess: async (_r, i) => {
      await Promise.all([qc.invalidateQueries({ queryKey: [QK_VENDAS_SAFRAPAY_ORFAS] }), invalidarPedido(qc, i.pedido_id ?? undefined)]);
    },
  });
}

export function useNaoRecebivelVendaSafrapay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: { nsu: string; classe: string; motivo: string }) => {
      const { data, error } = await rpc("fn_safrapay_venda_nao_recebivel", { p_nsu: i.nsu, p_classe: i.classe, p_motivo: i.motivo });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro || "O banco recusou a saída desta venda.");
      return data as { ok: true; classe_nome: string };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [QK_VENDAS_SAFRAPAY_ORFAS] }),
  });
}

export function useDesfazerNaoRecebivelVendaSafrapay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (nsu: string) => {
      const { data, error } = await rpc("fn_safrapay_venda_nao_recebivel_desfazer", { p_nsu: nsu });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro || "O banco recusou desfazer esta saída.");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [QK_VENDAS_SAFRAPAY_ORFAS] }),
  });
}
