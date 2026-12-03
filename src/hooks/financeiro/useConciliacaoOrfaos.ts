/**
 * ÓRFÃOS DE ENTRADA — camada de dados.
 *
 * Crédito bancário sem dono identificado. O operador diz de quem é, o banco
 * aprende o pagador e o ciclo segue sozinho (crédito → conta do cliente → FIFO).
 *
 * View e RPC ainda não estão nos types gerados: chamadas via `(supabase as any)`,
 * mesmo padrão de useContaCliente.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { normalizarPadraoOrfao, padraoOrfaoValido } from "@/lib/financeiro/orfaos";

export const QK_ORFAOS = "conciliacao-orfaos";
export const QK_ORFAOS_RESOLVIDOS = "orfaos-resolvidos";

export type SugestaoForca = "doc_e_cnpj_do_cliente" | "pagador_ja_ensinado" | "pedido_valor_data" | null;

export interface OrfaoEntrada {
  movimentacao_id: string;
  data_transacao: string;
  valor: number;
  meio: string | null;
  descricao: string | null;
  contraparte_nome: string | null;
  contraparte_documento: string | null;
  conta: string | null;
  dias_em_aberto: number | null;
  pos_corte: boolean | null;
  parceiro_sugerido_id: string | null;
  parceiro_sugerido_nome: string | null;
  sugestao_forca: SugestaoForca;
  pedido_sugerido_id: string | null;
  pedido_sugerido: string | null;
}

/** Fila de órfãos, mais recente primeiro. */
export function useConciliacaoOrfaos(enabled = true) {
  return useQuery({
    queryKey: [QK_ORFAOS],
    enabled,
    staleTime: 30_000,
    refetchOnMount: "always",
    queryFn: async (): Promise<OrfaoEntrada[]> => {
      const { data, error } = await (supabase as any)
        .from("vw_conciliacao_orfaos")
        .select("*")
        .order("data_transacao", { ascending: false });
      if (error) throw error;
      return (data ?? []) as OrfaoEntrada[];
    },
  });
}

export interface AtribuirOrfaoInput {
  movimentacao_id: string;
  parceiro_id: string;
  nota?: string | null;
}

export interface AtribuirOrfaoResultado {
  ok: boolean;
  erro?: string | null;
  lancamento_id?: string;
  valor?: number;
  pagador_aprendido?: boolean;
}

/**
 * Atribui o crédito a um cliente. FAIL-LOUD: erro do banco sobe e `ok: false`
 * também vira exceção, para quem chama mostrar a mensagem do banco.
 */
export function useAtribuirOrfao() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: AtribuirOrfaoInput): Promise<AtribuirOrfaoResultado> => {
      const { data: sessao } = await supabase.auth.getUser();

      const { data, error } = await (supabase as any).rpc("fn_extrato_atribuir_cliente", {
        p_movimentacao_id: input.movimentacao_id,
        p_parceiro_id: input.parceiro_id,
        p_nota: input.nota ?? null,
        p_user_id: sessao?.user?.id ?? null,
      });
      if (error) throw error;

      const res = (data ?? {}) as AtribuirOrfaoResultado;
      if (!res.ok) throw new Error(res.erro || "O banco recusou a atribuição desta entrada.");
      return res;
    },
    onSuccess: async (_res, input) => {
      const pedidoId = qc.getQueryData<OrfaoEntrada[]>([QK_ORFAOS])
        ?.find(o => o.movimentacao_id === input.movimentacao_id)?.pedido_sugerido_id;
      await Promise.all([
        qc.invalidateQueries({ queryKey: [QK_ORFAOS] }),
        qc.invalidateQueries({ queryKey: [QK_ORFAOS_RESOLVIDOS] }),
        qc.invalidateQueries({ queryKey: ["conta-cliente-saldo"] }),
        qc.invalidateQueries({ queryKey: ["entradas-reconhecer"] }),
        qc.invalidateQueries({ queryKey: ["primeiro-pagamento-fila"] }),
        invalidarPedido(qc, pedidoId),
      ]);
    },
  });
}

export interface ClasseSaidaOrfao { codigo: string; nome: string; ordem: number }
export interface OrfaoResolvido {
  movimentacao_id: string;
  data_transacao: string;
  valor: number;
  descricao: string | null;
  contraparte_nome: string | null;
  contraparte_documento: string | null;
  conta: string | null;
  classe: string;
  classe_nome: string;
  motivo: string;
  resolvido_em: string;
}

export function useClassesSaidaOrfao() {
  return useQuery({
    queryKey: ["classes-saida-orfao"],
    queryFn: async (): Promise<ClasseSaidaOrfao[]> => {
      const { data, error } = await (supabase as any).from("movimentacao_classe")
        .select("codigo,nome,ordem").eq("ativo", true).eq("saida_orfao", true).order("ordem");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useOrfaosResolvidos() {
  return useQuery({
    queryKey: [QK_ORFAOS_RESOLVIDOS],
    queryFn: async (): Promise<OrfaoResolvido[]> => {
      const { data, error } = await (supabase as any).from("vw_orfaos_resolvidos")
        .select("*").order("resolvido_em", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

interface NaoRecebivelResultado { ok: boolean; erro?: string; classe_nome?: string; valor?: number; regra_id?: string; aplicadas?: number }

export interface PreviaPadraoOrfao { casam_sem_classe: number; valor_total: number; casam_com_dono: number }

export function usePreviaPadraoOrfao(movimentacaoId: string, padrao: string, enabled: boolean) {
  const normalizado = normalizarPadraoOrfao(padrao);
  return useQuery({
    queryKey: ["orfao-padrao-previa", movimentacaoId, normalizado],
    enabled: enabled && padraoOrfaoValido(normalizado),
    staleTime: 0,
    queryFn: async (): Promise<PreviaPadraoOrfao> => {
      const { data, error } = await supabase.rpc("fn_orfao_padrao_previa", {
        p_movimentacao_id: movimentacaoId, p_padrao: normalizado,
      });
      if (error) throw error;
      const res = data as unknown as PreviaPadraoOrfao & { ok?: boolean; erro?: string };
      if (!res || res.ok === false) throw new Error(res?.erro ?? "O banco recusou a prévia desta regra.");
      return res;
    },
  });
}

export function useMarcarNaoRecebivel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { movimentacao_id: string; classe: string; motivo: string; aprender?: boolean; padrao?: string | null }): Promise<NaoRecebivelResultado> => {
      const { data, error } = await (supabase as any).rpc("fn_orfao_nao_recebivel", {
        p_movimentacao_id: input.movimentacao_id, p_classe: input.classe, p_motivo: input.motivo,
        p_aprender: input.aprender ?? false, p_padrao: input.aprender ? normalizarPadraoOrfao(input.padrao ?? "") : null,
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro || "O banco recusou a saída desta entrada.");
      return data;
    },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: [QK_ORFAOS] }), qc.invalidateQueries({ queryKey: [QK_ORFAOS_RESOLVIDOS] })]);
    },
  });
}

export function useDesfazerNaoRecebivel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { movimentacao_id: string }): Promise<NaoRecebivelResultado> => {
      const { data, error } = await (supabase as any).rpc("fn_orfao_nao_recebivel_desfazer", { p_movimentacao_id: input.movimentacao_id });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro || "O banco recusou desfazer esta saída.");
      return data;
    },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: [QK_ORFAOS] }), qc.invalidateQueries({ queryKey: [QK_ORFAOS_RESOLVIDOS] })]);
    },
  });
}
