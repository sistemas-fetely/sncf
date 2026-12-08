import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { nomeExibicao } from '@/lib/parceiros/nome';
import { exigirSucesso } from './regras';
import { useAuth } from '@/contexts/AuthContext';

// These read models/RPCs are already hosted; do not hand-edit generated types.
const db = supabase as any;
export type Transporte = { id: string; transportadora: string; valor: number | null; origem: string; referencia: string | null; data: string | null };
export type PedidoMarketplace = {
  pedido_id: string; id_externo: string; marketplace_codigo: string; marketplace_nome: string;
  numero_marketplace: string | null; cliente_nome: string | null; cidade: string | null; uf: string | null;
  valor_liquido: number | null; valor_frete: number | null; valor_bruto?: number | null; estagio: string | null; cd_codigo: string | null; nf_numero: string | null;
  rastreio_codigo: string | null; transportadora_id: string | null; transportadora_nome: string | null;
  custo_transporte: number | null; comissao_marketplace: number | null; frete_marketplace: number | null;
  transportes: Transporte[] | null;
  bling_numero: string | null; data_pedido: string | null; estagio_rotulo: string | null; estagio_ordem: number;
  area_responsavel: string | null; proxima_acao: string | null; eh_final: boolean; cd_nome: string | null;
  subetapa: string | null; horas_no_estagio: number | null; alerta: string | null; faturado_em: string | null;
  xpm_expedicao_codigo: string | null; servico_marketplace: string | null; rastreio_status: string | null;
  devolucao_numero: string | null; devolucao_status: string | null; cancelado_em: string | null;
  entregue_em: string | null; liquido_estimado: number | null; eh_desvio: boolean | null; agendado_para: string | null;
  estagio_pedido: string | null; liberado_para_postar: boolean | null; agendamento_liberado_em: string | null;
  shopify_order_name: string | null; shopify_id: string | null;
};
export type Portador = { id: string; nome: string };
export type Loja = { codigo: string; nome: string; centro_codigo: string | null; parceiro_id: string | null; portador_nome: string | null };
export type Estagio = { codigo: string; rotulo: string; ordem: number; eh_final: boolean; eh_desvio: boolean; proxima_acao: string | null };

async function lerTudo<T>(tabela: string, colunas = '*', ordenar = 'pedido_id'): Promise<T[]> {
  const linhas: T[] = [];
  for (let inicio = 0; ; inicio += 500) {
    const { data, error } = await db.from(tabela).select(colunas).order(ordenar).range(inicio, inicio + 499);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if ((data ?? []).length < 500) return linhas;
  }
}

export function useMarketplace() {
  return useQuery({ queryKey: ['marketplace', 'pedidos'], queryFn: () => lerTudo<PedidoMarketplace>('vw_gestao_marketplace', '*', 'pedido_id') });
}
export type TikTokSemBling = { shopify_id: string; order_name: string; tiktok_order_id: string | null; alerta: string };
/** Pedido TikTok pago na Shopify há +30 min sem TIK no Bling (integração TikTok→Bling caiu). */
export function useTikTokSemBling() {
  return useQuery({ queryKey: ['marketplace', 'tiktok-sem-bling'], queryFn: async () => {
    const { data, error } = await db.from('vw_marketplace_tiktok_sem_bling').select('shopify_id,order_name,tiktok_order_id,alerta').order('created_at_shopify');
    if (error) throw error;
    return (data ?? []) as TikTokSemBling[];
  } });
}
export function useAgendarMarketplace() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({ mutationFn: async (args: { pedidoId: string; data: string | null }) => {
    if (!user) throw new Error('Entre novamente para agendar o pedido.');
    const { error } = await db.rpc('fn_marketplace_agendar_pedido', {
      p_pedido_id: args.pedidoId, p_agendado_para: args.data, p_operador_id: user.id,
    });
    if (error) throw error;
  }, onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['marketplace'] }); } });
}
export function useCadastroMarketplace() {
  return useQuery({ queryKey: ['marketplace', 'cadastros'], queryFn: async () => {
    const [lojas, padroes, perfis, parceiros, estagios] = await Promise.all([
      lerTudo<any>('marketplace_loja', 'codigo,nome,centro_codigo', 'codigo'),
      lerTudo<any>('marketplace_transportadora_padrao', 'marketplace_codigo,parceiro_id', 'marketplace_codigo'),
      db.from('transportadora_perfil').select('transportadora_id').eq('ativo', true),
      lerTudo<any>('parceiros_comerciais', 'id,razao_social,nome_fantasia', 'id'),
      db.from('pedido_estagio_canal').select('estagio_codigo,rotulo,ordem,proxima_acao,pedido_estagio!inner(eh_final,eh_desvio)')
        .eq('canal', 'B2C').eq('ativo', true).eq('visivel_no_pipeline', true).neq('estagio_codigo', 'recebido').order('ordem'),
    ]);
    if (perfis.error) throw perfis.error;
    if (estagios.error) throw estagios.error;
    const ids = new Set((perfis.data ?? []).map((p: { transportadora_id: string }) => p.transportadora_id));
    const nomes = new Map<string, string>(parceiros.map(p => [p.id, nomeExibicao(p.razao_social, p.nome_fantasia)]));
    const portadores: Portador[] = parceiros.filter(p => ids.has(p.id)).map(p => ({ id: p.id, nome: nomes.get(p.id) ?? p.id })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const fases: Estagio[] = (estagios.data ?? []).map((e: { estagio_codigo: string; rotulo: string; ordem: number; proxima_acao: string | null; pedido_estagio: { eh_final: boolean; eh_desvio: boolean } }) => ({
      codigo: e.estagio_codigo, rotulo: e.rotulo, ordem: e.ordem, proxima_acao: e.proxima_acao,
      eh_final: e.pedido_estagio.eh_final, eh_desvio: e.pedido_estagio.eh_desvio,
    }));
    return { portadores, estagios: fases, lojas: lojas.map(l => {
      const parceiro_id = padroes.find(p => p.marketplace_codigo === l.codigo)?.parceiro_id ?? null;
      return { ...l, parceiro_id, portador_nome: parceiro_id ? nomes.get(parceiro_id) ?? parceiro_id : null } as Loja;
    }) };
  } });
}
export function useRegistrarTransporte() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (args: { p_pedido_id: string; p_parceiro_id: string; p_valor: number | null; p_referencia: string; p_data_servico: string; p_observacao: string }) => {
    const { data, error } = await db.rpc('fn_pedido_transporte_registrar', { ...args, p_origem: 'manual' });
    if (error) throw error;
    exigirSucesso(data);
  }, onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['marketplace'] }); } });
}
export function usePortadorPadrao() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (args: { p_marketplace_codigo: string; p_parceiro_id: string | null; p_observacao: string }) => {
    const { data, error } = await db.rpc('fn_marketplace_transportadora_padrao_set', args);
    if (error) throw error;
    exigirSucesso(data);
  }, onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['marketplace'] }); } });
}
export type ItemPedidoMarketplace = { id: string; descricao: string; cod_cadastro: string | null; sku: string | null; quantidade: number; valor_unitario: number; subtotal: number | null };
/** Itens + valor_bruto (a view não traz o bruto), carregados só quando a gaveta abre. */
export function useDetalheMarketplace(pedidoId: string | null) {
  return useQuery({ queryKey: ['marketplace', 'detalhe', pedidoId], enabled: !!pedidoId, queryFn: async () => {
    const [itens, ped] = await Promise.all([
      db.from('pedido_itens').select('id,descricao,cod_cadastro,sku,quantidade,valor_unitario,subtotal').eq('pedido_id', pedidoId).order('ordem'),
      db.from('pedidos').select('valor_bruto,valor_frete').eq('id', pedidoId).maybeSingle(),
    ]);
    if (itens.error) throw itens.error;
    if (ped.error) throw ped.error;
    return { itens: (itens.data ?? []) as ItemPedidoMarketplace[], valor_bruto: ped.data?.valor_bruto as number | null ?? null, valor_frete: ped.data?.valor_frete as number | null ?? null };
  } });
}
