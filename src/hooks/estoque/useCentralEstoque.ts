import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import type { CentroColuna } from "@/lib/estoque/centralEstoque";
import type { ReposicaoSp } from "@/lib/estoque/reposicaoSp";

const sb = supabase;

/** Chaves de estoque/conciliação que a Central também derruba depois de qualquer ação. */
export async function invalidarEstoque(qc: QueryClient) {
  await Promise.all(
    ["central-estoque", "central-estoque-canais", "central-estoque-reservas", "reposicao-sp", "estoque-cockpit", "vw_estoque_cockpit", "conciliacao-estoque", "estoque-centro", "shopify-estoque-retido"]
      .map((k) => qc.invalidateQueries({ queryKey: [k] })),
  );
  await qc.invalidateQueries({ queryKey: ["lista", "vw_central_estoque_produto"] });
  await qc.invalidateQueries({ queryKey: ["estoque-alerta-produto"] });
}

export function useColunasCentralEstoque() {
  return useQuery({
    queryKey: ["central-estoque", "colunas"],
    queryFn: async () => {
      const { data, error } = await sb.from("vw_central_estoque_colunas" as any)
        .select("codigo,rotulo,ordem,papel").order("ordem");
      if (error) throw error;
      return (data ?? []) as unknown as CentroColuna[];
    },
  });
}

export interface CanaisProduto {
  bling: { centro: string; bling_atual: number | null; sncf_disponivel: number | null; diff: number | null }[];
  shopify: { centro: string; shopify_atual: number | null; sncf_virtual: number | null; diff: number | null }[];
  fop: { estoque_fop: number | null; status_rotulo: string | null } | null;
  retB2c: { id: string; motivo: string; retido_em: string } | null;
  retCanal: { id: string; canal: string; centro_codigo: string | null; motivo: string; retido_em: string }[];
  reposicao: Omit<ReposicaoSp, "peso_g">[];
}

export function useCanaisProduto(sku: string | null) {
  return useQuery({
    queryKey: ["central-estoque-canais", sku],
    enabled: !!sku,
    queryFn: async (): Promise<CanaisProduto> => {
      if (!sku) throw new Error("Produto não informado.");
      const [b, s, f, r1, r2, rp] = await Promise.all([
        sb.from("vw_estoque_bling_sync").select("centro, bling_atual, sncf_disponivel, diff").eq("sku", sku),
        sb.from("vw_estoque_shopify_sync").select("centro, shopify_atual, sncf_virtual, diff").eq("sku", sku),
        sb.from("vw_fop_status_estoque").select("estoque_fop, status_rotulo").eq("sku", sku).maybeSingle(),
        sb.from("shopify_estoque_retencao").select("id, motivo, retido_em").eq("sku", sku).is("liberado_em", null).maybeSingle(),
        sb.from("estoque_retencao_canal").select("id, canal, centro_codigo, motivo, retido_em").eq("sku", sku).is("liberado_em", null),
        sb.from("vw_reposicao_sp").select("*").eq("sku", sku),
      ]);
      for (const r of [b, s, f, r1, r2, rp]) if (r.error) throw r.error;
      return { bling: b.data ?? [], shopify: s.data ?? [], fop: f.data ?? null, retB2c: r1.data ?? null, retCanal: r2.data ?? [], reposicao: rp.data ?? [] } as CanaisProduto;
    },
  });
}

/** Reter/liberar estoque por canal. B2C mantém o caminho atual (shopify_estoque_retencao). */
export function useRetencaoCanal() {
  const qc = useQueryClient();
  const reter = useMutation({
    mutationFn: async ({ sku, canal, centro, motivo }: { sku: string; canal: string; centro?: string | null; motivo: string }) => {
      if (motivo.trim().length < 3) throw new Error("Informe o motivo da retenção.");
      const { data: u } = await supabase.auth.getUser();
      const uid = u.user?.id ?? null;
      const { error } = canal === "B2C"
        ? await sb.from("shopify_estoque_retencao").insert({ sku, motivo: motivo.trim(), retido_por: uid })
        : await sb.from("estoque_retencao_canal").insert({ sku, canal, centro_codigo: centro || null, motivo: motivo.trim(), retido_por: uid });
      if (error) throw error;
    },
    onSuccess: async () => { toast.success("Estoque retido no canal."); await invalidarEstoque(qc); },
    onError: (e) => toast.error(`Falha ao reter: ${formatError(e)}`),
  });
  const liberar = useMutation({
    mutationFn: async ({ sku, canal, id }: { sku: string; canal: string; id?: string }) => {
      if (canal === "B2C") {
        const { error } = await sb.rpc("fn_shopify_estoque_liberar", { p_skus: [sku] });
        if (error) throw error;
        return;
      }
      if (!id) throw new Error("Retenção não informada.");
      const { data: u } = await supabase.auth.getUser();
      const { data, error } = await sb.from("estoque_retencao_canal")
        .update({ liberado_em: new Date().toISOString(), liberado_por: u.user?.id ?? null })
        .eq("id", id).is("liberado_em", null).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Nenhuma retenção aberta foi encerrada (sem permissão ou já liberada).");
    },
    onSuccess: async () => { toast.success("Estoque liberado no canal."); await invalidarEstoque(qc); },
    onError: (e) => toast.error(`Falha ao liberar: ${formatError(e)}`),
  });
  return { reter, liberar };
}

export type ReservaDetalhe = {
  fonte: string; pedido_id: string | null; shopify_id: string | null; id_externo: string | null;
  canal: string | null; estagio: string | null; quantidade: number | null; data_ref: string | null;
};

/** Pedidos que compõem o "Reserv." de um SKU num CD — mesma fonte da vw_estoque_centro. */
export function useReservasCentro(sku: string | null, centro: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["central-estoque-reservas", sku, centro],
    enabled: enabled && !!sku && !!centro,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vw_estoque_reserva_detalhe")
        .select("fonte, pedido_id, shopify_id, id_externo, canal, estagio, quantidade, data_ref")
        .eq("sku", sku!)
        .eq("centro_codigo", centro!)
        .order("data_ref", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ReservaDetalhe[];
    },
  });
}
