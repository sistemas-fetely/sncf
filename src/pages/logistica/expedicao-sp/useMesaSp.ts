import { lerServicosCorreios, rotuloServico } from "@/hooks/pedidos/useServicosCorreios";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ehTransferenciaMesa, mensagemEntregaTi, type EntregaTransferencia } from "./transferenciaInterna";
import { useMoverMesaSp } from "./useMoverMesaSp";
import { dadosDaPrepostagem, montarEtiquetaCorreiosZpl } from "@/lib/logistica/etiquetaCorreiosZpl";
import { escolherImpressora, imprimirZpl, listarImpressoras, qzDisponivel } from "@/lib/impressao/qz";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";
import { etiquetaSncfASubstituir, motivoSubstituicaoAgencia, normalizarBipe } from "@/lib/logistica/postagemAgencia";
import { supabase } from "@/integrations/supabase/client";
import type { PedidoAChegar } from "./aChegar";
import { formatError } from "@/lib/format-error";
import { buscarImagensProdutos } from "@/hooks/useImagemProduto";
import { executarInstrucaoRpc } from "@/lib/pedidos/instrucaoExpedicao";
import { transportadoraNfDiverge } from "@/lib/logistica/trocaModalMesa";
import type { DanfeEtiqueta } from "./impressaoMesa";
import {
  EVENTO_ROTEADO,
  type AguardandoNfMesa, type CaixaSugerida, type DadosImpressao, type DocumentoMesa, type EtapaMesa, type CancelamentoMesa, type EdicaoLojaMesa, type EventoMesa, type IdentidadesPedidoMesa, type ItemChecklistEmbalagem, type ItemConferido, type ItemPedidoMesa,
  type ImagemProdutoMesa, type ModalEntrega, type ModalRegra, type PedidoMesa, type VdModoModal, type PesoEstimado, type ModalSugerido, type ExecutorMesa,
} from "./tipos";

/**
 * POR-QUE-UM-CLIENTE-SEM-TIPOS: a F0 desta frente criou `b2c_modal_entrega`,
 * `b2c_modal_regra` e as quatro `fn_mesa_sp_*` direto no banco, mas
 * `src/integrations/supabase/types.ts` (arquivo gerado) ainda não foi regerado —
 * e regerar não é escopo desta PR. Sem isso o cliente tipado recusa os nomes.
 *
 * Em vez de espalhar `as any` por cada chamada, o furo mora AQUI, em um único
 * ponto nomeado: um `SupabaseClient` sem o genérico `Database`. O builder
 * continua tipado; o que se perde é só a checagem do nome da tabela. Toda linha
 * que sai daqui é imediatamente estreitada nos tipos de `tipos.ts`.
 *
 * REMOVER quando types.ts for regerado: trocar `supabaseMesa` por `supabase`.
 */
const supabaseMesa = supabase as unknown as SupabaseClient;
import type { DimCaixa } from "@/lib/logistica/caixaEmbalagem";

export const CHAVE_PEDIDOS_MESA = ["mesa-sp", "pedidos"] as const;
export const CHAVE_EVENTOS_MESA = ["mesa-sp", "eventos"] as const;
export const CHAVE_IDENTIDADES_MESA = ["mesa-sp", "identidades"] as const;
export const CHAVE_MARCACOES_MESA = ["mesa-sp", "marcacoes-embalagem"] as const;
export const CHAVE_CANCELAMENTOS_MESA = ["mesa-sp", "cancelamentos"] as const;
export const CHAVE_EDICOES_LOJA_MESA = ["mesa-sp", "edicoes-loja"] as const;
export const CHAVE_DOCUMENTOS_MESA = ["mesa-sp", "documentos"] as const;
export const CHAVE_AGUARDANDO_NF_MESA = ["mesa-sp", "aguardando-nf"] as const;
export const CHAVE_A_CHEGAR_MESA = ["mesa-sp", "a-chegar"] as const;

/** Pré-chegada somente leitura; usa o staleTime global e a rede de segurança da Mesa. */
export function useAChegarMesaSp() {
  return useQuery({
    queryKey: CHAVE_A_CHEGAR_MESA,
    refetchInterval: 30_000,
    queryFn: async (): Promise<PedidoAChegar[]> => {
      const { data, error } = await supabase.from("vw_mesa_sp_a_chegar")
        .select("*").order("recebido_em", { ascending: true });
      if (error) throw error;
      const exp = await expectativasDoDespacho((data ?? []).flatMap((p) => p.pedido_id && (p.despachar_ate || p.despacho_motivo_sem_data) ? [p.pedido_id] : []));
      return (data ?? []).map((p) => ({ ...p, data_expectativa_cliente: p.pedido_id ? exp.get(p.pedido_id) ?? null : null }));
    },
  });
}

/** VD-DESPACHAR-ATE: data que o cliente espera receber, só para o tooltip do selo de despacho. */
async function expectativasDoDespacho(ids: string[]): Promise<Map<string, string | null>> {
  const m = new Map<string, string | null>();
  if (!ids.length) return m;
  const { data, error } = await supabase.from("pedidos").select("id, data_expectativa_cliente").in("id", ids);
  if (error) throw new Error(`ler expectativa do cliente: ${mensagemErro(error)}`);
  for (const r of data ?? []) m.set(r.id, r.data_expectativa_cliente);
  return m;
}

/**
 * Mensagem de erro do Postgres/PostgREST sem engolir nada (FAIL-LOUD).
 * `formatError` é a doutrina da casa: o erro do PostgREST não é `Error` de
 * verdade em runtime, e `String(e)` nele devolve "[object Object]".
 */
const mensagemErro = formatError;

/**
 * Pedidos da Mesa SP com a etapa JÁ DERIVADA no banco (`vw_mesa_sp_quadro`).
 * Fonte única da etapa: a tela não calcula estação nenhuma.
 */
export function usePedidosMesaSp() {
  return useQuery({
    queryKey: CHAVE_PEDIDOS_MESA,
    staleTime: 15 * 1000,
    refetchInterval: 30_000,
    queryFn: async (): Promise<PedidoMesa[]> => {
      const { data, error } = await supabaseMesa
        .from("vw_mesa_sp_quadro")
        .select(
          "pedido_id, id_externo, canal, estagio, valor_liquido, recebido_em, endereco_entrega, cliente_nome, cd_codigo, cd_rotulo, etapa, etapa_ordem, etapa_rotulo, limite_min, entrou_em, minutos_parado, estourou_limite, servico_correios, frete_cliente_valor, frete_gratis, instrucao_expedicao, instrucao_expedicao_lida_em, instrucao_pendente, ti_exige_nf, agendado_para, postagem_bloqueada, liberado_para_postar, itens_faltando, item_pode_ter_chegado, modal_efetivo, despachar_ate, despacho_rotulo, despacho_situacao, despacho_motivo_sem_data, despacho_servico, despacho_prazo_dias",
        )
        .order("recebido_em", { ascending: true });
      if (error) throw new Error(`ler quadro da mesa: ${mensagemErro(error)}`);
      const ids = (data ?? []).map((p) => p.pedido_id);
      const atencaoPorPedido = new Map<string, { atencao_nivel: string | null; atencao_motivo: string | null }>();
      if (ids.length) {
        const { data: atencao, error: erroAtencao } = await supabaseMesa.from("pedidos").select("id, atencao_nivel, atencao_motivo").in("id", ids);
        if (erroAtencao) throw new Error(`ler atenção dos pedidos da mesa: ${mensagemErro(erroAtencao)}`);
        for (const p of atencao ?? []) atencaoPorPedido.set(p.id, p);
      }
      const internos = (data ?? []).filter((p) => ehTransferenciaMesa(p.canal)).map((p) => p.pedido_id);
      const destinos = new Map<string, { destino_interno: string | null; destino_centro_id: string | null }>();
      if (internos.length) {
        const { data: ds, error: ed } = await supabaseMesa.from("pedidos").select("id,destino_interno,destino_centro_id").in("id", internos);
        if (ed) throw new Error(`ler destinos internos: ${mensagemErro(ed)}`);
        for (const d of ds ?? []) destinos.set(d.id, d);
      }
      const prioridades = new Map<string, Pick<PedidoMesa, "modal_previsto" | "corte_em" | "puxar_ate" | "corte_flexivel" | "despacho_status" | "despacho_status_motivo">>();
      if (ids.length) {
        const { data: pr, error: ePr } = await supabaseMesa.from("vw_mesa_sp_prioridade")
          .select("pedido_id, modal, corte_em, puxar_ate, corte_flexivel, despacho_status, despacho_status_motivo").in("pedido_id", ids);
        if (ePr) throw new Error(`ler prioridade da mesa: ${mensagemErro(ePr)}`);
        for (const r of pr ?? []) if (r.pedido_id) prioridades.set(r.pedido_id, {
          modal_previsto: r.modal || null, corte_em: r.corte_em, puxar_ate: r.puxar_ate,
          corte_flexivel: r.corte_flexivel === true, despacho_status: r.despacho_status, despacho_status_motivo: r.despacho_status_motivo,
        });
      }
      const expectativas = await expectativasDoDespacho((data ?? []).flatMap((p) => p.despachar_ate || p.despacho_motivo_sem_data ? [p.pedido_id] : []));
      return ((data ?? []) as (Omit<PedidoMesa, "id"> & { pedido_id: string })[]).map(({ pedido_id, ...p }) => ({
        ...p,
        id: pedido_id,
        ...atencaoPorPedido.get(pedido_id),
        ...destinos.get(pedido_id),
        ...prioridades.get(pedido_id),
        data_expectativa_cliente: expectativas.get(pedido_id) ?? null,
        ...(ehTransferenciaMesa(p.canal) ? { instrucao_expedicao: null, instrucao_expedicao_lida_em: null, instrucao_pendente: false } : {}),
        valor_liquido: Number(p.valor_liquido ?? 0),
        minutos_parado: p.minutos_parado == null ? null : Number(p.minutos_parado),
        estourou_limite: p.estourou_limite === true,
        frete_cliente_valor: p.frete_cliente_valor == null ? null : Number(p.frete_cliente_valor),
      }));
    },
  });
}

/** Etapas ativas por canal (`mesa_sp_etapa`) — colunas do quadro e rótulos. */
export function useEtapasMesaSp() {
  return useQuery({
    queryKey: ["mesa-sp", "etapas"],
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<EtapaMesa[]> => {
      const { data, error } = await supabaseMesa
        .from("mesa_sp_etapa")
        .select("canal, codigo, ordem, rotulo, limite_min, coluna_quadro, ordem_quadro")
        .eq("ativo", true)
        .order("ordem", { ascending: true });
      if (error) throw new Error(`ler etapas da mesa: ${mensagemErro(error)}`);
      return (data ?? []) as EtapaMesa[];
    },
  });
}

export function useLerInstrucaoExpedicao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { p_pedido_id: string }) => executarInstrucaoRpc("fn_mesa_sp_ler_instrucao", args),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: CHAVE_PEDIDOS_MESA }),
        qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA }),
      ]);
      toast.success("Instrução marcada como lida.");
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** Eventos `mesa_*` (+ o roteamento) dos pedidos listados — alimenta trilha e sub-estação. */
export function useEventosMesaSp(pedidoIds: string[]) {
  const chave = [...pedidoIds].sort().join(",");
  return useQuery({
    queryKey: [...CHAVE_EVENTOS_MESA, chave],
    enabled: pedidoIds.length > 0,
    staleTime: 15 * 1000,
    queryFn: async (): Promise<EventoMesa[]> => {
      const { data, error } = await supabaseMesa
        .from("pedido_eventos")
        .select("id, pedido_id, tipo_evento, descricao, criado_em, metadata")
        .in("pedido_id", pedidoIds)
        .or(`tipo_evento.like.mesa_%,tipo_evento.eq.${EVENTO_ROTEADO}`)
        .order("criado_em", { ascending: true });
      if (error) throw new Error(`ler eventos da mesa: ${mensagemErro(error)}`);
      return (data ?? []) as EventoMesa[];
    },
  });
}

/** Identidades externas dos pedidos listados, lidas em uma única consulta à visão B2C. */
export function useIdentidadesMesaSp(pedidoIds: string[]) {
  const chave = [...pedidoIds].sort().join(",");
  return useQuery({
    queryKey: [...CHAVE_IDENTIDADES_MESA, chave],
    meta: { pesada: true },
    enabled: pedidoIds.length > 0,
    staleTime: 15 * 1000,
    queryFn: async (): Promise<Map<string, IdentidadesPedidoMesa>> => {
      const { data, error } = await supabaseMesa
        .from("vw_gestao_b2c_pedido")
        .select("pedido_id, order_name, bling_pedido_numero, nf_refs")
        .in("pedido_id", pedidoIds);
      if (error) throw new Error(`ler identidades dos pedidos: ${mensagemErro(error)}`);

      const mapa = new Map<string, IdentidadesPedidoMesa>();
      for (const linha of (data ?? []) as IdentidadesPedidoMesa[]) {
        if (linha.pedido_id) mapa.set(linha.pedido_id, linha);
      }
      // The B2C identity view does not include B2B; keep its authorized NF visible.
      const semNf = pedidoIds.filter((id) => !mapa.get(id)?.nf_refs);
      if (semNf.length > 0) {
        const { data: nfs, error: erroNfs } = await supabaseMesa.from("nfs_emitidas")
          .select("pedido_venda_id, numero, serie").in("pedido_venda_id", semNf)
          .eq("tipo", "saida").eq("situacao", "autorizada")
          .is("substituida_por_nf_id", null).is("anulada_por_devolucao_em", null);
        if (erroNfs) throw new Error(`ler NF dos pedidos da mesa: ${mensagemErro(erroNfs)}`);
        for (const nf of nfs ?? []) {
          if (!nf.pedido_venda_id || !nf.numero) continue;
          const anterior = mapa.get(nf.pedido_venda_id);
          mapa.set(nf.pedido_venda_id, {
            pedido_id: nf.pedido_venda_id,
            order_name: anterior?.order_name ?? null,
            bling_pedido_numero: anterior?.bling_pedido_numero ?? null,
            nf_refs: [anterior?.nf_refs, `${nf.serie ?? ""}-${nf.numero}`.replace(/^-/, "")].filter(Boolean).join(", "),
          });
        }
      }
      return mapa;
    },
  });
}

/**
 * Picking list do pedido: itens + EAN.
 * O EAN não mora em `pedido_itens` — vem do espelho `sncf_produtos` pelo SKU,
 * que é a fonte canônica de cadastro (cobertura hoje: 100% dos SKUs do B2C).
 * Foto de produto NÃO mora aqui: ela vem de `vw_produto_imagem_final` pelo hook
 * `useImagensProdutosMesa` (a view resolve a prioridade única de fotos), e
 * entra na conferência como conferência visual, nunca como dado do item.
 */
export function useItensPedidoMesa(pedidoId: string | null) {
  return useQuery({
    queryKey: ["mesa-sp", "itens", pedidoId],
    enabled: !!pedidoId,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<ItemPedidoMesa[]> => {
      const { data, error } = await supabaseMesa
        .from("pedido_itens")
        .select("id, sku, descricao, quantidade, ordem")
        .eq("pedido_id", pedidoId)
        .order("ordem", { ascending: true });
      if (error) throw new Error(`ler itens do pedido: ${mensagemErro(error)}`);

      const itens = (data ?? []) as { id: string; sku: string | null; descricao: string; quantidade: number }[];
      const skus = [...new Set(itens.map((i) => i.sku).filter((s): s is string => !!s))];

      const eanPorSku = new Map<string, string>();
      const codPorSku = new Map<string, string>();
      if (skus.length > 0) {
        const { data: prods, error: eProd } = await supabaseMesa
          .from("sncf_produtos")
          .select("sku, ean, cod_cadastro")
          .in("sku", skus);
        if (eProd) throw new Error(`ler EAN dos produtos: ${mensagemErro(eProd)}`);
        for (const p of (prods ?? []) as { sku: string; ean: string | null; cod_cadastro: string | null }[]) {
          if (p.cod_cadastro && p.cod_cadastro.trim() !== "") codPorSku.set(p.sku, p.cod_cadastro.trim());
          if (p.ean && p.ean.trim() !== "") eanPorSku.set(p.sku, p.ean.trim());
        }
      }

      return itens.map((i) => ({
        id: i.id,
        sku: i.sku,
        descricao: i.descricao,
        quantidade: i.quantidade,
        ean: i.sku ? eanPorSku.get(i.sku) ?? null : null,
        cod_cadastro: i.sku ? codPorSku.get(i.sku) ?? null : null,
      }));
    },
  });
}

/**
 * Fotos de conferência visual dos SKUs pedidos (`vw_produto_imagem_final`). A view
 * resolve a prioridade única; o leitor compartilhado consulta por SKU em fatias
 * de 300. FOTO-NÃO-É-CAMINHO-CRÍTICO: se a leitura falhar, a estação segue
 * sem fotos e sem erro na cara do operador — por isso o erro vira mapa vazio
 * com aviso no console, nunca throw.
 */
export function useImagensProdutosMesa(skus: string[]) {
  const chave = [...new Set(skus)].sort().join(",");
  return useQuery({
    queryKey: ["mesa-sp", "imagens-produtos-final", chave],
    enabled: chave !== "",
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<Map<string, ImagemProdutoMesa>> => {
      try {
        const imagens = await buscarImagensProdutos("sku", skus);
        const mapa = new Map<string, ImagemProdutoMesa>();
        for (const [sku, imagem] of imagens) mapa.set(sku, { sku, ...imagem });
        return mapa;
      } catch (error) {
        console.warn(`fotos dos produtos indisponíveis: ${mensagemErro(error)}`);
        return new Map();
      }
    },
  });
}

/**
 * Dimensão de modais (ativos E inativos): opções de escolha filtram `ativo`;
 * nomes no histórico (MOTOBOY/LALAMOVE antigos) continuam resolvendo.
 */
export function useModaisEntrega() {
  return useQuery({
    queryKey: ["mesa-sp", "modais"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ModalEntrega[]> => {
      const { data, error } = await supabaseMesa
        .from("b2c_modal_entrega")
        .select("codigo, nome, tem_rastreio_automatico, exige_etiqueta_correios, sem_despacho, ativo")
        .order("nome", { ascending: true });
      if (error) throw new Error(`ler modais de entrega: ${mensagemErro(error)}`);
      return (data ?? []) as ModalEntrega[];
    },
  });
}

/** Entrega escolhida na venda direta → modal operacional da Mesa SP. */
export function useVdModosModal() {
  return useQuery({
    queryKey: ["mesa-sp", "vd-modos-modal"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<VdModoModal[]> => {
      const { data, error } = await supabaseMesa
        .from("vd_modo_modal")
        .select("modo, modal_codigo");
      if (error) throw new Error(`ler modais da venda direta: ${mensagemErro(error)}`);
      return (data ?? []) as VdModoModal[];
    },
  });
}

/**
 * Caixas reais avaliadas contra o pedido selecionado (`fn_mesa_sp_caixas_sugeridas`).
 * A RPC devolve UMA linha por caixa, já com `cabe`, `motivo` e a `sugerida`
 * (a menor que serve). Falha aqui NÃO trava a embalagem: quem chama decide
 * mostrar o erro em faixa discreta e seguir sem sugestão.
 */
export function useCaixasSugeridas(pedidoId: string | null) {
  return useQuery({
    queryKey: ["mesa-sp", "caixas-sugeridas", pedidoId],
    enabled: !!pedidoId,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<CaixaSugerida[]> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_caixas_sugeridas", {
        p_pedido_id: pedidoId,
      });
      if (error) throw new Error(`sugerir caixas: ${mensagemErro(error)}`);
      return (data ?? []) as CaixaSugerida[];
    },
  });
}

/** Peso estimado pela ficha (itens + caixa). Só sugestão: a balança decide. */
export function usePesoEstimado(pedidoId: string | null, caixaCodigo: string | null, volumes: number) {
  const vol = Number.isFinite(volumes) && volumes >= 1 ? Math.floor(volumes) : 1;
  return useQuery({
    queryKey: ["mesa-sp", "peso-estimado", pedidoId, caixaCodigo, vol],
    enabled: !!pedidoId,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<PesoEstimado | null> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_peso_estimado", {
        p_pedido_id: pedidoId,
        p_caixa_codigo: caixaCodigo,
        p_volumes: vol,
      });
      if (error) throw new Error(`estimar peso: ${mensagemErro(error)}`);
      return (data ?? null) as PesoEstimado | null;
    },
  });
}

/**
 * Rotina de bancada por modal. Uma consulta só para todos os modais: a lista é
 * pequena e o operador troca de modal no meio do gesto — buscar por modal
 * deixaria a lista piscar a cada troca.
 */
export function useChecklistEmbalagem() {
  return useQuery({
    queryKey: ["mesa-sp", "checklist-embalagem"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ItemChecklistEmbalagem[]> => {
      const { data, error } = await supabaseMesa
        .from("b2c_embalagem_checklist")
        .select("id, modal_codigo, ordem, rotulo, obrigatorio, observacao")
        .eq("ativo", true)
        .order("modal_codigo", { ascending: true })
        .order("ordem", { ascending: true });
      if (error) throw new Error(`ler checklist de embalagem: ${mensagemErro(error)}`);
      return (data ?? []) as ItemChecklistEmbalagem[];
    },
  });
}

/**
 * Marcações da rotina JÁ GRAVADAS para este pedido (`b2c_embalagem_marcacao`).
 * A rotina atravessa dois sistemas (o operador sai para o Bling e volta), então
 * a marcação é ato persistido — não estado de tela. Devolve os `item_id`.
 */
export function useMarcacoesEmbalagem(pedidoId: string | null) {
  return useQuery({
    queryKey: [...CHAVE_MARCACOES_MESA, pedidoId],
    enabled: !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabaseMesa
        .from("b2c_embalagem_marcacao")
        .select("item_id")
        .eq("pedido_id", pedidoId);
      if (error) throw new Error(`ler marcações da rotina: ${mensagemErro(error)}`);
      return ((data ?? []) as { item_id: string }[]).map((m) => m.item_id);
    },
  });
}

/**
 * Marca/desmarca um item da rotina. Sem toast de sucesso: o gesto é miúdo e
 * repetido — o retorno é o próprio check gravado. Falha sobe INTEIRA (FAIL-LOUD)
 * e a tela volta ao estado anterior porque a verdade é a query do banco.
 */
export function useMarcarRotina() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_item_id: string; p_marcado: boolean }) => {
      const { error } = await supabaseMesa.rpc("fn_mesa_sp_marcar_rotina", args);
      if (error) throw new Error(mensagemErro(error));
      return args;
    },
    onSuccess: (args) => {
      void qc.invalidateQueries({ queryKey: [...CHAVE_MARCACOES_MESA, args.p_pedido_id] });
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e));
    },
  });
}

/** Estado de cada documento do pedido — vem PRONTO de `fn_mesa_sp_documentos`; a tela não calcula nada. */
export function useDocumentosMesa(pedidoId: string | null) {
  return useQuery({
    queryKey: [...CHAVE_DOCUMENTOS_MESA, pedidoId],
    enabled: !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<DocumentoMesa[]> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_documentos", { p_pedido_id: pedidoId });
      if (error) throw new Error(`ler documentos do pedido: ${mensagemErro(error)}`);
      return ((data ?? []) as DocumentoMesa[]).slice().sort((a, b) => a.ordem - b.ordem);
    },
  });
}

export function useDadosImpressao(pedidoId: string | null) {
  return useQuery({
    queryKey: [...CHAVE_DOCUMENTOS_MESA, "dados-impressao", pedidoId],
    enabled: !!pedidoId,
    staleTime: 0,
    queryFn: async (): Promise<DadosImpressao> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_dados_impressao", { p_pedido_id: pedidoId });
      if (error) throw new Error(`ler dados de impressão: ${mensagemErro(error)}`);
      if (!data) throw new Error("ler dados de impressão: o banco não devolveu dados para este pedido.");
      return data as DadosImpressao;
    },
  });
}

/** Aviso fiscal informativo: resolve o modal da transportadora pelo cadastro. */
export function useAvisoTransportadoraNf(pedidoId: string | null) {
  return useQuery({
    queryKey: ["mesa-sp", "aviso-transportadora-nf", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      const { data: modal, error: em } = await supabaseMesa.rpc("fn_mesa_sp_modal_do_pedido", { p_pedido_id: pedidoId });
      if (em) throw new Error(mensagemErro(em));
      const { data: nfs, error: en } = await supabaseMesa.from("nfs_emitidas")
        .select("transportadora_nome, transportadora_cnpj").eq("pedido_venda_id", pedidoId)
        .eq("situacao", "autorizada").is("substituida_por_nf_id", null).is("anulada_por_devolucao_em", null)
        .order("autorizada_em", { ascending: false, nullsFirst: false });
      if (en) throw new Error(mensagemErro(en));
      const { data: mapas, error: ep } = await supabaseMesa.from("mesa_sp_transportadora_modal")
        .select("modal_codigo, parceiros_comerciais(cnpj)");
      if (ep) throw new Error(mensagemErro(ep));
      const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
      for (const nf of nfs ?? []) {
        if (!nf.transportadora_nome || !digitos(nf.transportadora_cnpj)) continue;
        const mapa = (mapas ?? []).find((m) => {
          const parceiro = Array.isArray(m.parceiros_comerciais) ? m.parceiros_comerciais[0] : m.parceiros_comerciais;
          return digitos(parceiro?.cnpj) === digitos(nf.transportadora_cnpj);
        });
        const modalNf = mapa?.modal_codigo ?? "TRANSPORTADORA";
        if (transportadoraNfDiverge(modal as string | null, modalNf)) return nf.transportadora_nome as string;
      }
      return null;
    },
  });
}

/** DANFE Simplificado – Etiqueta: campos lidos do XML no servidor (edge nf-danfe-etiqueta). */
async function lerDanfeEtiqueta(pedidoId: string): Promise<DanfeEtiqueta> {
  const { data, error } = await supabase.functions.invoke("nf-danfe-etiqueta", { body: { pedido_id: pedidoId } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const corpo = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
    throw new Error(corpo?.error ?? error.message);
  }
  if (!data?.ok) throw new Error(data?.error ?? "resposta inválida da DANFE etiqueta.");
  return data as DanfeEtiqueta;
}
const chaveDanfe = (pedidoId: string | null) => [...CHAVE_DOCUMENTOS_MESA, "danfe-etiqueta", pedidoId] as const;
const atrasoDanfe = (tentativa: number) => 400 * (tentativa + 1);

/** Prévia do status da DANFE na tela; erro nunca "gruda": reabrir o pedido busca de novo. */
export function useDanfeEtiqueta(pedidoId: string | null, temNf: boolean) {
  return useQuery({
    queryKey: chaveDanfe(pedidoId),
    enabled: !!pedidoId && temNf,
    retry: 2,
    retryDelay: atrasoDanfe,
    staleTime: 5 * 60_000,
    refetchOnMount: (q) => (q.state.status === "error" ? "always" : true),
    queryFn: () => lerDanfeEtiqueta(pedidoId!),
  });
}

/** Busca a DANFE no clique de imprimir: reaproveita só sucesso em cache; erro cacheado é ignorado (até 2 novas tentativas). */
export function buscarDanfeNaHora(qc: QueryClient, pedidoId: string): Promise<DanfeEtiqueta> {
  const estado = qc.getQueryState(chaveDanfe(pedidoId));
  return qc.fetchQuery({
    queryKey: chaveDanfe(pedidoId),
    queryFn: () => lerDanfeEtiqueta(pedidoId),
    staleTime: estado?.status === "success" ? 5 * 60_000 : 0,
    retry: 2,
    retryDelay: atrasoDanfe,
  });
}

/** RPC miúda de documento (marcar/rastreio): toast de erro inteiro e relê os documentos. */
function useRpcDocumento<TArgs extends { p_pedido_id: string }>(nome: string, sucesso: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: TArgs) => {
      const { error } = await supabaseMesa.rpc(nome, args);
      if (error) throw new Error(mensagemErro(error));
      return args;
    },
    onSuccess: async (args) => {
      if (sucesso) toast.success(sucesso);
      await qc.invalidateQueries({ queryKey: [...CHAVE_DOCUMENTOS_MESA, args.p_pedido_id] });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e));
    },
  });
}

export function useMarcarDocumento() {
  return useRpcDocumento<{ p_pedido_id: string; p_documento_id: string; p_marcado: boolean }>("fn_mesa_sp_marcar_documento", null);
}

export function useRegistrarRastreio() {
  return useRpcDocumento<{ p_pedido_id: string; p_codigo: string }>("fn_mesa_sp_registrar_rastreio", "Código de rastreio registrado.");
}

export function useConcluirDocumentos() {
  return useRpcMesa<{ p_pedido_id: string }>(
    "fn_mesa_sp_documentos_ok",
    () => "Documentos concluídos — pedido liberado para despacho.",
  );
}

/** Regras de CEP → modal. A resolução (prefixo mais longo) mora em `tipos.ts`. */
export function useRegrasModal() {
  return useQuery({
    queryKey: ["mesa-sp", "modal-regras"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ModalRegra[]> => {
      const { data, error } = await supabaseMesa
        .from("b2c_modal_regra")
        .select("prefixo_cep, modal_codigo, prioridade")
        .eq("ativo", true);
      if (error) throw new Error(`ler regras de modal: ${mensagemErro(error)}`);
      return (data ?? []) as ModalRegra[];
    },
  });
}

/**
 * Chamada de RPC da mesa com a doutrina de erro da casa: as quatro funções
 * lançam EXCEPTION com mensagem em português pensada para o operador. A mensagem
 * sobe INTEIRA para o toast — nunca é trocada por um "erro ao salvar" genérico.
 */
function useRpcMesa<TArgs extends Record<string, unknown>>(
  nome: string,
  aoDarCerto: (mensagem: string) => string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: TArgs) => {
      const { data, error } = await supabaseMesa.rpc(nome, args);
      if (error) throw new Error(mensagemErro(error));
      return data;
    },
    onSuccess: () => {
      toast.success(aoDarCerto(nome));
      // A sub-estação é derivada de evento: sem invalidar os dois, a tela fica
      // mostrando a estação anterior até o staleTime vencer.
      void qc.invalidateQueries({ queryKey: CHAVE_PEDIDOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_CANCELAMENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EDICOES_LOJA_MESA });
      // A embalagem apaga as marcações no próprio banco: a tela só relê.
      void qc.invalidateQueries({ queryKey: CHAVE_MARCACOES_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_DOCUMENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_AGUARDANDO_NF_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_A_CHEGAR_MESA });
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e));
    },
  });
}

/** B2B embalados aguardando NF, com o estado da solicitação ao Fiscal (`vw_fila_mesa_sp_aguardando_nf`). */
export function useAguardandoNfMesa() {
  return useQuery({
    queryKey: CHAVE_AGUARDANDO_NF_MESA,
    staleTime: 15 * 1000,
    queryFn: async (): Promise<AguardandoNfMesa[]> => {
      const { data, error } = await supabaseMesa.from("vw_fila_mesa_sp_aguardando_nf").select("*");
      if (error) throw new Error(`ler B2B aguardando NF: ${mensagemErro(error)}`);
      return (data ?? []) as AguardandoNfMesa[];
    },
  });
}

/** `fn_mesa_sp_solicitar_nf` — grava o evento e avisa o Fiscal; repetir = reenviar o aviso. */
export function useSolicitarNf() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_observacao: string | null }) => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_solicitar_nf", args);
      if (error) throw new Error(mensagemErro(error));
      return (data ?? {}) as { ok?: boolean; notificados?: number };
    },
    onSuccess: async (r) => {
      if (r.notificados === 0) {
        toast.warning("Solicitação registrada, mas ninguém do Fiscal está cadastrado para receber o aviso.");
      } else {
        toast.success(`NF solicitada ao Fiscal — ${r.notificados ?? "?"} pessoa(s) avisada(s).`);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: CHAVE_AGUARDANDO_NF_MESA }),
        qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA }),
      ]);
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e));
    },
  });
}

export function usePuxarPedido() {
  return useRpcMesa<{ p_pedido_id: string }>(
    "fn_mesa_sp_puxar_pedido",
    () => "Pedido puxado para separação.",
  );
}

export function useEntregarTransferenciaMesa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_recebido_por: string | null }) => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_entregar_transferencia", args);
      if (error) throw new Error(mensagemErro(error));
      const r = data as EntregaTransferencia & { erro?: string };
      if (!r?.ok) throw new Error(r?.erro ?? "A entrega não foi registrada.");
      return r;
    },
    onSuccess: async (r) => { await qc.invalidateQueries(); toast.success(mensagemEntregaTi(r)); },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

export function useIniciarConferencia() {
  return useRpcMesa<{ p_pedido_id: string }>(
    "fn_mesa_sp_iniciar_conferencia",
    () => "Separação concluída — pedido em conferência.",
  );
}

function useRpcEsperaItem<T extends Record<string, unknown>>(nome: string, mensagem: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: T) => {
      const { data, error } = await supabaseMesa.rpc(nome, args);
      if (error) throw new Error(mensagemErro(error));
      if (data?.ok !== true) throw new Error(data?.erro ?? 'A espera por item não foi atualizada.');
      return data;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['mesa-sp'] }); toast.success(mensagem); },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

export function useAguardarItemMesa() {
  return useRpcEsperaItem<{ p_pedido_id: string; p_itens: { sku: string; quantidade: number }[]; p_motivo: string }>('fn_mesa_sp_aguardar_item', 'Espera por item registrada.');
}

export function useItemChegouMesa() {
  return useRpcEsperaItem<{ p_pedido_id: string; p_observacao: string | null }>('fn_mesa_sp_item_chegou', 'Item chegou — pedido voltou para separação.');
}

export function useVoltarSeparacao() {
  return useMoverMesaSp("Pedido voltou para separação.");
}

export function useRegistrarConferencia() {
  return useRpcMesa<{
    p_pedido_id: string;
    p_itens: ItemConferido[];
    p_ok: boolean;
    p_motivo: string | null;
  }>("fn_mesa_sp_registrar_conferencia", () => "Conferência registrada.");
}

export function useEmbalar() {
  return useRpcMesa<{
    p_pedido_id: string;
    p_peso_kg: number;
    p_volumes: number;
    p_modal: string;
    /**
     * Rótulos marcados na bancada — mantido por COMPATIBILIDADE. A trava real é
     * o banco: a RPC lê `b2c_embalagem_marcacao` e recusa item obrigatório em falta.
     */
    p_checklist: string[];
    /**
     * Caixa escolhida pelo operador (`b2c_embalagem_caixa.codigo`). Opcional:
     * null = embalagem registrada sem caixa informada. A RPC recusa código
     * inexistente, mas aceita caixa diferente da sugerida — escolha é humana.
     */
    p_caixa_codigo: string | null;
    /** Caixa avulsa (fora do cadastro): medidas em cm. Correios exige caixa OU isto. */
    p_caixa_dim?: DimCaixa | null;
  }>("fn_mesa_sp_embalar", () => "Embalagem registrada.");
}

/** MESA-SP-CAIXA-OBRIGATORIA: novo mesa_embalado com a caixa, mesmo peso/volumes do último. */
export function useCorrigirCaixaEmbalagem() {
  return useRpcMesa<{ p_pedido_id: string; p_caixa_codigo: string | null; p_caixa_dim: DimCaixa | null }>(
    "fn_mesa_sp_corrigir_caixa", () => "Embalagem corrigida — caixa registrada.",
  );
}

export interface CaixaAtiva { codigo: string; nome: string; comprimento_cm: number; largura_cm: number; altura_cm: number }

/** Todas as caixas ativas do cadastro, para escolha quando a regra não sugere nenhuma. */
export function useCaixasAtivas(enabled = true) {
  return useQuery({
    queryKey: ["mesa-sp", "caixas-ativas"],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<CaixaAtiva[]> => {
      const { data, error } = await supabaseMesa.from("b2c_embalagem_caixa")
        .select("codigo, nome, comprimento_cm, largura_cm, altura_cm").eq("ativo", true).order("ordem");
      if (error) throw new Error(`ler caixas: ${mensagemErro(error)}`);
      return (data ?? []) as CaixaAtiva[];
    },
  });
}

interface FalhaDespachoLote {
  pedido_id: string;
  id_externo: string | null;
  erro: string;
}

export interface ItemResultadoLote {
  pedido_id: string;
  id_externo: string | null;
  referencia: string | null;
  ok: boolean;
  erro: string | null;
}

export interface ResultadoDespachoLote {
  modal: string;
  despachados: number;
  falhas: FalhaDespachoLote[];
  itens: ItemResultadoLote[];
  total: number;
}

const EVENTO_AGENCIA = "mesa_postagem_agencia";

/** Pedido tem o evento "postagem na agência"? */
export async function temPostagemAgencia(pedidoId: string): Promise<boolean> {
  const { data, error } = await supabaseMesa
    .from("pedido_eventos").select("id").eq("pedido_id", pedidoId).eq("tipo_evento", EVENTO_AGENCIA).limit(1);
  if (error) throw new Error(`ler postagem na agência: ${mensagemErro(error)}`);
  return (data ?? []).length > 0;
}

async function lerPrepostagemViva(pedidoId: string): Promise<PrepostagemViva | null> {
  const { data, error } = await supabaseMesa
    .from("correios_prepostagem").select("id, codigo_objeto, servico, status")
    .eq("pedido_id", pedidoId).neq("status", "cancelada").maybeSingle();
  if (error) throw new Error(`ler pré-postagem: ${mensagemErro(error)}`);
  return (data as PrepostagemViva | null) ?? null;
}

/**
 * MESA-SP-AGENCIA-BIPE-VENCE: com agência + etiqueta SNCF viva diferente do bipado,
 * cancela a etiqueta nos Correios (edge, que também desvincula) ANTES do despacho.
 * Falha da edge sobe com a mensagem real — e o pedido não despacha.
 */
export async function substituirEtiquetaSeAgencia(pedidoId: string, bipado: string | null): Promise<string | null> {
  if (!normalizarBipe(bipado)) return null;
  const pp = await lerPrepostagemViva(pedidoId);
  if (!pp?.codigo_objeto) return null;
  const temAgencia = await temPostagemAgencia(pedidoId);
  const sncf = etiquetaSncfASubstituir({ temAgencia, codigoSncf: pp.codigo_objeto, codigoBipado: bipado });
  if (!sncf) return null;
  await chamarPrepostagem({
    acao: "cancelar", pedido_id: pedidoId, prepostagem_id: pp.id,
    motivo: motivoSubstituicaoAgencia(bipado ?? "", sncf),
  });
  return sncf;
}

/** Aviso da linha: agência marcada + etiqueta SNCF viva → código dela (ou null). */
export function useEtiquetaSncfAgencia(pedidoId: string | null) {
  const ppQ = usePrepostagemViva(pedidoId);
  const agQ = useQuery({
    queryKey: [...CHAVE_EVENTOS_MESA, pedidoId, "agencia"],
    enabled: !!pedidoId,
    queryFn: () => temPostagemAgencia(pedidoId as string),
  });
  const codigo = agQ.data && ppQ.data?.codigo_objeto ? ppQ.data.codigo_objeto : null;
  return { codigo, temAgencia: agQ.data === true, erro: agQ.error ?? ppQ.error ?? null };
}

/**
 * Coleta do dia: o Correios não busca um pedido, busca as caixas. Antes da RPC,
 * cada pedido com agência tem a etiqueta SNCF substituída; quem falha nesse passo
 * fica fora do lote e entra nas falhas nomeadas. Toast de falhas não some sozinho.
 */
export function useDespacharLote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_modal: string; p_itens: { pedido_id: string; referencia: string | null }[] }): Promise<ResultadoDespachoLote> => {
      const preFalhas: ItemResultadoLote[] = [];
      const seguem: typeof args.p_itens = [];
      for (const it of args.p_itens) {
        try {
          await substituirEtiquetaSeAgencia(it.pedido_id, it.referencia);
          seguem.push(it);
        } catch (e) {
          preFalhas.push({
            pedido_id: it.pedido_id, id_externo: null, referencia: it.referencia, ok: false,
            erro: `Etiqueta SNCF não cancelada nos Correios: ${mensagemErro(e)}`,
          });
        }
      }
      let r: ResultadoDespachoLote = { modal: args.p_modal, despachados: 0, falhas: [], itens: [], total: 0 };
      if (seguem.length > 0) {
        const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_despachar_lote", { p_modal: args.p_modal, p_itens: seguem });
        if (error) throw new Error(mensagemErro(error));
        r = data as unknown as ResultadoDespachoLote;
      }
      return {
        ...r,
        itens: [...(r.itens ?? []), ...preFalhas],
        falhas: [...(r.falhas ?? []), ...preFalhas.map((f) => ({ pedido_id: f.pedido_id, id_externo: f.id_externo, erro: f.erro ?? "" }))],
        total: args.p_itens.length,
      };
    },
    onSuccess: (r) => {
      const falhas = r?.falhas ?? [];
      if ((r?.despachados ?? 0) > 0) {
        toast.success(`${r.despachados} de ${r.total} pedido(s) despachado(s) — ${r.modal} coletou.`);
      }
      if (falhas.length > 0) {
        toast.error(
          `${falhas.length} pedido(s) não despacharam:\n` +
            falhas.map((f) => `${f.id_externo ?? f.pedido_id}: ${f.erro}`).join("\n"),
          { duration: Infinity, closeButton: true },
        );
      }
      void qc.invalidateQueries({ queryKey: CHAVE_PEDIDOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_DOCUMENTOS_MESA });
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e), { duration: Infinity, closeButton: true });
    },
  });
}

/** Despacho unitário: mesma substituição por agência antes da RPC; erro fica até fechar. */
/** Origem do pedido selecionado (`pedidos.origem`): decide a porta da retirada (VD × B2C). */
export function useOrigemPedidoMesa(pedidoId: string | null) {
  return useQuery({
    queryKey: ["mesa-sp", "origem-pedido", pedidoId],
    enabled: !!pedidoId,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabaseMesa.from("pedidos").select("origem").eq("id", pedidoId!).maybeSingle();
      if (error) throw new Error(`ler origem do pedido: ${mensagemErro(error)}`);
      return (data as { origem: string | null } | null)?.origem ?? null;
    },
  });
}

export function useDespachar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_modal: string; p_referencia: string | null; p_executor: string | null }) => {
      try {
        await substituirEtiquetaSeAgencia(args.p_pedido_id, args.p_referencia);
      } catch (e) {
        throw new Error(`Etiqueta SNCF não cancelada nos Correios: ${mensagemErro(e)}`);
      }
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_despachar", args);
      if (error) throw new Error(mensagemErro(error));
      return data;
    },
    onSuccess: () => {
      toast.success("Pedido despachado — saiu da mesa.");
      void qc.invalidateQueries({ queryKey: CHAVE_PEDIDOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_CANCELAMENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EDICOES_LOJA_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_DOCUMENTOS_MESA });
    },
    onError: (e: unknown) => {
      toast.error(mensagemErro(e), { duration: Infinity, closeButton: true });
    },
  });
}

/** Cancelamentos solicitados pelos clientes dos pedidos listados (`fn_mesa_sp_cancelamentos`). */
export function useCancelamentosMesaSp(pedidoIds: string[]) {
  const ids = [...new Set(pedidoIds)].sort();
  return useQuery({
    queryKey: [...CHAVE_CANCELAMENTOS_MESA, ids],
    enabled: ids.length > 0,
    staleTime: 15 * 1000,
    queryFn: async (): Promise<Map<string, CancelamentoMesa>> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_cancelamentos", { p_pedido_ids: ids });
      if (error) throw new Error(`ler cancelamentos solicitados: ${mensagemErro(error)}`);
      const mapa = new Map<string, CancelamentoMesa>();
      for (const linha of (data ?? []) as CancelamentoMesa[]) {
        if (linha.pedido_id) mapa.set(linha.pedido_id, linha);
      }
      return mapa;
    },
  });
}

export function useEdicoesLojaMesaSp(pedidoIds: string[]) {
  const ids = [...new Set(pedidoIds)].sort();
  return useQuery({
    queryKey: [...CHAVE_EDICOES_LOJA_MESA, ids],
    enabled: ids.length > 0,
    staleTime: 15_000,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Map<string, EdicaoLojaMesa>> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_edicoes_loja", { p_pedido_ids: ids });
      if (error) throw new Error(`ler edições da loja: ${mensagemErro(error)}`);
      const mapa = new Map<string, EdicaoLojaMesa>();
      for (const linha of (data ?? []) as EdicaoLojaMesa[]) {
        if (linha.pedido_id) mapa.set(linha.pedido_id, linha);
      }
      return mapa;
    },
  });
}

export function usePedirNfNovaMesa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (pedidoId: string) => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_pedir_nf_nova", { p_pedido_id: pedidoId });
      if (error) throw new Error(mensagemErro(error));
      return (data ?? {}) as { devolucao_numero?: string; chamado?: string | null };
    },
    onSuccess: async (r) => {
      toast.success(`NF nova pedida ao Fiscal — correção ${r.devolucao_numero}${r.chamado ? ` · chamado ${r.chamado}` : ""}`);
      await qc.invalidateQueries({ queryKey: CHAVE_EDICOES_LOJA_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

export function useDevolverFila() {
  return useMoverMesaSp("Pedido devolvido para a fila.");
}

/** Encerra pedido com cancelamento solicitado: itens voltaram à prateleira e o pedido sai da mesa como cancelado. */
export function useEncerrarCancelado() {
  return useRpcMesa<{ p_pedido_id: string }>(
    "fn_mesa_sp_encerrar_cancelado",
    () => "Pedido encerrado — itens de volta à prateleira.",
  );
}

/** Modal sugerido pelo banco para o pedido (`fn_mesa_sp_modal_sugerido`); null = escolha livre. */
export function useModalSugerido(pedidoId: string | null) {
  return useQuery({
    queryKey: ["mesa-sp", "modal-sugerido", pedidoId],
    enabled: !!pedidoId,
    queryFn: async (): Promise<ModalSugerido | null> => {
      const { data, error } = await supabaseMesa.rpc("fn_mesa_sp_modal_sugerido", { p_pedido_id: pedidoId });
      if (error) throw new Error(`ler modal sugerido: ${mensagemErro(error)}`);
      const r = data as ModalSugerido | null;
      return r && r.modal ? r : null;
    },
  });
}

/** Executores ativos de todos os modais (`mesa_sp_executor`), na ordem do banco. */
export function useExecutoresMesa() {
  return useQuery({
    queryKey: ["mesa-sp", "executores"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ExecutorMesa[]> => {
      const { data, error } = await supabaseMesa
        .from("mesa_sp_executor")
        .select("codigo, modal_codigo, nome, rotulo_cliente, exige_referencia, ordem")
        .eq("ativo", true)
        .order("ordem", { ascending: true });
      if (error) throw new Error(`ler executores: ${mensagemErro(error)}`);
      return (data ?? []) as ExecutorMesa[];
    },
  });
}

/** Troca de modal com motivo — precisa vir ANTES de `fn_mesa_sp_embalar`. */
export function useTrocarModal() {
  const qc = useQueryClient();
  const rpc = useRpcMesa<{ p_pedido_id: string; p_modal: string; p_motivo: string }>(
    "fn_mesa_sp_trocar_modal",
    () => "Troca de modal registrada.",
  );
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_modal: string; p_motivo: string }) => {
      try {
        await cancelarPrepostagemSeSairDeCorreios(args.p_pedido_id, args.p_modal, args.p_motivo);
      } catch (e) {
        toast.error(mensagemErro(e)); // etiqueta não cancelou: a troca não acontece
        throw e;
      }
      return rpc.mutateAsync(args); // erro do RPC é avisado pelo useRpcMesa
    },
    onSettled: (_d, _e, a) => {
      if (!a) return;
      void qc.invalidateQueries({ queryKey: [...CHAVE_DOCUMENTOS_MESA, a.p_pedido_id] });
      // MESA-SP-MODAL-EFETIVO-DOCS: a chave de dados de impressão não casa com o prefixo acima.
      void qc.invalidateQueries({ queryKey: [...CHAVE_DOCUMENTOS_MESA, "dados-impressao", a.p_pedido_id] });
    },
  });
}

export function usePostarAgencia() {
  return useRpcDocumento<{ p_pedido_id: string }>(
    "fn_mesa_sp_postar_agencia",
    "Postagem na agência marcada — bipe o código do comprovante no despacho.",
  );
}

// ── ETIQUETA-CORREIOS-SNCF (29/10/2026): pré-postagem Correios gerada pelo SNCF ──

export interface PrepostagemViva {
  id: string;
  codigo_objeto: string | null;
  servico: string | null;
  status: string;
}

/** Erro da edge com a mensagem real (corpo `erro`), nunca o genérico do SDK. */
async function erroDaEdge(error: unknown): Promise<Error> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = (error as any)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const b = await ctx.json();
      if (b?.erro) return new Error(b.detalhe && !b.detalhe.payload ? `${b.erro} — ${JSON.stringify(b.detalhe)}` : b.erro);
    } catch { /* corpo não-JSON */ }
  }
  return new Error(mensagemErro(error));
}

export async function chamarPrepostagem<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("correios-prepostagem", { body });
  if (error) throw await erroDaEdge(error);
  return data as T;
}

export function usePrepostagemViva(pedidoId: string | null) {
  return useQuery({
    queryKey: [...CHAVE_DOCUMENTOS_MESA, pedidoId, "prepostagem"],
    enabled: !!pedidoId,
    queryFn: async (): Promise<PrepostagemViva | null> => {
      const { data, error } = await supabaseMesa
        .from("correios_prepostagem")
        .select("id, codigo_objeto, servico, status")
        .eq("pedido_id", pedidoId)
        .neq("status", "cancelada")
        .maybeSingle();
      if (error) throw new Error(`ler pré-postagem: ${mensagemErro(error)}`);
      return (data as PrepostagemViva | null) ?? null;
    },
  });
}

/** Abre o PDF do rótulo (10x15) numa janela própria e manda imprimir. */
export function imprimirPdfBase64(b64: string, janela?: Window): boolean {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const w = janela ?? window.open("", "_blank");
  if (!w || w.closed) { URL.revokeObjectURL(url); return false; }
  w.addEventListener("load", () => { try { w.print(); } catch { /* visualizador do PDF imprime */ } });
  w.location.href = url;
  window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  return true;
}

/** Monta o ZPL da etiqueta Correios a partir da pré-postagem gravada (não cria nem altera nada). */
export async function lerZplCorreios(prepostagemId: string): Promise<{ zpl: string; codigo_objeto: string }> {
  const { data: pp, error } = await supabaseMesa.from("correios_prepostagem")
    .select("codigo_objeto, servico, cartao, payload_envio, status").eq("id", prepostagemId).maybeSingle();
  if (error) throw new Error(`ler pré-postagem: ${mensagemErro(error)}`);
  if (!pp || pp.status === "cancelada") throw new Error("Pré-postagem não encontrada ou cancelada.");
  const { data: ct, error: eC } = await supabaseMesa.from("correios_cartao_postagem").select("contrato").eq("cartao", pp.cartao).maybeSingle();
  if (eC) throw new Error(`ler cartão de postagem: ${mensagemErro(eC)}`);
  const servicos = await lerServicosCorreios(false);
  const dados = dadosDaPrepostagem({ ...pp, servico: rotuloServico(servicos, pp.servico) }, ct?.contrato ?? null);
  return { zpl: montarEtiquetaCorreiosZpl(dados), codigo_objeto: dados.codigoObjeto };
}

/** Envia o ZPL Correios à Zebra da estação (mesmo caminho QZ da etiqueta do marketplace). */
export async function imprimirCorreiosNaZebra(prepostagemId: string): Promise<{ ok: true; codigo_objeto: string } | { ok: false; erro: string }> {
  const { zpl, codigo_objeto } = await lerZplCorreios(prepostagemId);
  const disp = await qzDisponivel();
  if (!disp.ok) return { ok: false, erro: `QZ Tray: ${disp.erro}` };
  const impressora = escolherImpressora(await listarImpressoras());
  if (!impressora) return { ok: false, erro: "nenhuma impressora Zebra encontrada" };
  await imprimirZpl(impressora, zpl);
  return { ok: true, codigo_objeto };
}

let rendererZpl: Promise<typeof import("zpl-renderer-js/external")> | null = null;
function carregarRendererZpl() {
  rendererZpl ??= (async () => {
    const [mod, wasm] = await Promise.all([import("zpl-renderer-js/external"), import("zpl-renderer-js/wasm?url")]);
    await mod.init({ wasmUrl: wasm.default });
    return mod;
  })().catch((e) => { rendererZpl = null; throw e; });
  return rendererZpl;
}

/** Renderiza cada bloco ^XA…^XZ como PNG (data URL), 8 dpmm. Usado na Prévia e no "Abrir PDF". */
export async function renderizarZplPng(zpl: string, larguraMm = 101.6, alturaMm = 152.4): Promise<string[]> {
  const blocos = zpl.match(/\^XA[\s\S]*?\^XZ/g) ?? [];
  if (!blocos.length) throw new Error("ZPL sem etiqueta para renderizar.");
  const { zplToBase64Async } = await carregarRendererZpl();
  const imgs: string[] = [];
  for (const b of blocos) {
    const b64 = await zplToBase64Async(b, larguraMm, alturaMm, 8, { grayscaleOutput: true });
    if (!b64) throw new Error("O renderizador local não devolveu imagem para a prévia.");
    imgs.push(`data:image/png;base64,${b64}`);
  }
  return imgs;
}

/** Prévia do ZPL da etiqueta Correios como imagem (8 dpmm, 10x15). */
export async function previaZplCorreios(prepostagemId: string): Promise<string> {
  const { zpl } = await lerZplCorreios(prepostagemId);
  return (await renderizarZplPng(zpl))[0];
}

/** Alternativa: PDF oficial dos Correios (edge existente, ação rotulo). */
export function useAbrirPdfCorreios() {
  return useMutation({
    mutationFn: async (prepostagemId: string) => {
      const janela = window.open("", "_blank");
      const rot = await chamarPrepostagem<{ pdf_base64: string }>({ acao: "rotulo", prepostagem_id: prepostagemId });
      if (!imprimirPdfBase64(rot.pdf_base64, janela ?? undefined)) throw new Error("O navegador bloqueou a janela do PDF. Libere pop-ups para esta página.");
    },
    onError: (e: unknown) => toast.error(mensagemErro(e)),
  });
}

/** Gera (ou reaproveita) a pré-postagem e imprime o rótulo no mesmo clique. */
export function useGerarEtiquetaCorreios() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ pedidoId, prepostagemId, servico, motivoTroca, trocarServico }: {
      pedidoId: string; prepostagemId?: string | null;
      /** MESA-SP-TROCA-SERVICO-CORREIOS: serviço escolhido e motivo quando difere do cliente. */
      servico?: string | null; motivoTroca?: string | null;
      /** Pré-postagem viva em outro serviço: cancela e gera nova numa ação só. */
      trocarServico?: boolean;
    }) => {
      let id = trocarServico ? null : (prepostagemId ?? null);
      if (trocarServico && prepostagemId) {
        await chamarPrepostagem({ acao: "cancelar", prepostagem_id: prepostagemId, motivo: `Troca de serviço: ${motivoTroca?.trim() || `voltar ao serviço do cliente (${servico})`}` });
      }
      if (!id) {
        const r = await chamarPrepostagem<{ prepostagem: { id: string } }>({
          acao: "criar", pedido_id: pedidoId,
          ...(servico ? { servico } : {}), ...(motivoTroca?.trim() ? { motivo_troca_servico: motivoTroca.trim() } : {}),
        });
        id = r.prepostagem.id;
      }
      // MESA-SP-ETIQUETA-CORREIOS-ZPL: Zebra via QZ com o ZPL do SNCF; sem QZ, PDF dos Correios.
      const zebra = await imprimirCorreiosNaZebra(id);
      if (zebra.ok) return { pedidoId, modo: "zpl" as const, codigo_objeto: zebra.codigo_objeto, aviso: null as string | null, pdf_base64: null as string | null };
      const rot = await chamarPrepostagem<{ pdf_base64: string; codigo_objeto: string }>({ acao: "rotulo", prepostagem_id: id });
      return { pedidoId, modo: "pdf" as const, codigo_objeto: rot.codigo_objeto, aviso: "erro" in zebra ? zebra.erro : null, pdf_base64: rot.pdf_base64 };
    },
    onSuccess: async (r) => {
      if (r.modo === "zpl") toast.success(`Etiqueta Correios ${r.codigo_objeto} enviada para a Zebra.`);
      else if (!imprimirPdfBase64(r.pdf_base64!)) toast.error("O navegador bloqueou a janela de impressão. Libere pop-ups para esta página.");
      else toast.warning(`Zebra indisponível (${r.aviso}) — abrindo o PDF dos Correios ${r.codigo_objeto}.`);
      await qc.invalidateQueries({ queryKey: [...CHAVE_DOCUMENTOS_MESA, r.pedidoId] });
      void qc.invalidateQueries({ queryKey: CHAVE_EVENTOS_MESA });
      void qc.invalidateQueries({ queryKey: CHAVE_PEDIDOS_MESA });
    },
    onError: async (e: unknown, v) => {
      toast.error(mensagemErro(e));
      // A pré-postagem pode ter nascido mesmo com o rótulo falhando: relê para mostrar "Reimprimir".
      await qc.invalidateQueries({ queryKey: [...CHAVE_DOCUMENTOS_MESA, v.pedidoId] });
    },
  });
}

/**
 * Antes de trocar o modal: saindo de um modal com etiqueta Correios, cancela a pré-postagem viva
 * nos Correios e desvincula o código do pedido (a função de troca recusa se ainda houver viva).
 */
export async function cancelarPrepostagemSeSairDeCorreios(pedidoId: string, modalNovo: string, motivo: string) {
  const { data: m, error } = await supabaseMesa
    .from("b2c_modal_entrega").select("exige_etiqueta_correios").eq("codigo", modalNovo).maybeSingle();
  if (error) throw new Error(`ler modal: ${mensagemErro(error)}`);
  if (m?.exige_etiqueta_correios) return;
  await chamarPrepostagem({ acao: "cancelar", pedido_id: pedidoId, motivo: `Troca de modal para ${modalNovo}: ${motivo}` });
}

/**
 * MESA-SP-DESPACHO-PELO-RASTREIO: por pedido do lote Correios, a etiqueta SNCF viva cujo código
 * é o rastreio vigente, e se há postagem na agência. pedido_id → { codigoSncf, temAgencia }.
 */
export function useEtiquetasSncfColeta(pedidoIds: string[]) {
  const ids = [...new Set(pedidoIds)].sort();
  return useQuery({
    queryKey: [...CHAVE_DOCUMENTOS_MESA, "coleta-sncf", ids],
    enabled: ids.length > 0,
    queryFn: async (): Promise<Record<string, { codigoSncf: string | null; temAgencia: boolean }>> => {
      const [pp, ras, ag] = await Promise.all([
        supabaseMesa.from("correios_prepostagem").select("pedido_id, codigo_objeto").in("pedido_id", ids).neq("status", "cancelada"),
        supabaseMesa.from("vw_pedido_rastreio_vigente").select("pedido_id, codigo_rastreio").in("pedido_id", ids),
        supabaseMesa.from("pedido_eventos").select("pedido_id").in("pedido_id", ids).eq("tipo_evento", EVENTO_AGENCIA),
      ]);
      for (const r of [pp, ras, ag]) if (r.error) throw new Error(`ler etiquetas da coleta: ${mensagemErro(r.error)}`);
      const vigentes = new Set((ras.data ?? []).map((r: { pedido_id: string; codigo_rastreio: string }) => `${r.pedido_id}|${r.codigo_rastreio}`));
      const agencia = new Set((ag.data ?? []).map((r: { pedido_id: string }) => r.pedido_id));
      const out: Record<string, { codigoSncf: string | null; temAgencia: boolean }> = {};
      for (const id of ids) out[id] = { codigoSncf: null, temAgencia: agencia.has(id) };
      for (const p of (pp.data ?? []) as { pedido_id: string; codigo_objeto: string | null }[]) {
        if (p.codigo_objeto && vigentes.has(`${p.pedido_id}|${p.codigo_objeto}`)) out[p.pedido_id].codigoSncf = p.codigo_objeto;
      }
      return out;
    },
  });
}
