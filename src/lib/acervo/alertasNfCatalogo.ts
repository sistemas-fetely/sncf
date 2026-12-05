import type { Database } from '@/integrations/supabase/types';
import { filtrarCelulas, contarOpcoes, valorDimensao, type DimensaoCatalogo, type CelulaCatalogo, type FiltroCatalogo, type InfoProdutoCatalogo, type ProdutoRevisao } from './revisaoCatalogo';
import { posicaoBloco } from './blocosFicha';

export type LinhaAlertaNf = Pick<Database['public']['Views']['mv_conciliacao_fila']['Row'], 'linha_id' | 'sku' | 'cod_cadastro' | 'nome_comercial' | 'valor_destino'>;
export type AlertaNfCatalogo = { id: string; sku: string; cod_cadastro: string; nome: string; nf_numero: string; ncm_nf: string; ncm_cadastro: string };
export type ParNcmConfirmado = Pick<Database['public']['Tables']['ncm_nf_confirmacao']['Row'], 'sku' | 'nf_numero' | 'ncm_nf' | 'ncm_cadastro'>;
type ContextoAlertas = { nomes: Record<string, string>; blocoDe: Record<string, string>; info?: Record<string, InfoProdutoCatalogo> };
const referenciaFiltro = (a: AlertaNfCatalogo): CelulaCatalogo => ({ id: a.id, cod_cadastro: a.cod_cadastro, campo: 'ncm', tipo: 'erro', dono: 'operacoes', status: 'pendente', leitura_id: '', erro: null, escolha: null, resolvido_em: null, resolvido_por: null, valor_base: null, valor_sistema: a.ncm_cadastro, valor_planilha: a.ncm_cadastro });
const chave = (a: ParNcmConfirmado) => JSON.stringify([a.sku, a.nf_numero, a.ncm_nf, a.ncm_cadastro]);

/** The materialized branch owns this detail format; malformed data is an error, never a hidden alert. */
export function lerAlertasNf(linhas: LinhaAlertaNf[], confirmados: ParNcmConfirmado[]): AlertaNfCatalogo[] {
  const pares = new Set(confirmados.map(chave));
  return linhas.map(l => {
    const partes = /^NF (.+?): (.+?) → cadastro: (.+)$/.exec(l.valor_destino ?? '');
    if (!partes || !l.linha_id || !l.sku || !l.cod_cadastro) throw new Error('Alerta NCM × NF sem identificação ou detalhe válido.');
    return { id: l.linha_id, sku: l.sku, cod_cadastro: l.cod_cadastro, nome: l.nome_comercial ?? '', nf_numero: partes[1], ncm_nf: partes[2], ncm_cadastro: partes[3] };
  }).filter(a => !pares.has(chave(a)));
}

/** Use the existing product/dimension filters, but keep alerts outside the change/selection model. */
export function filtrarAlertasNf(alertas: AlertaNfCatalogo[], filtro: FiltroCatalogo, ctx: ContextoAlertas, ignorar?: DimensaoCatalogo): AlertaNfCatalogo[] {
  if ((ignorar !== 'tipo' && filtro.tipo !== 'todos' && filtro.tipo !== 'alerta_nf') || (filtro.natureza && filtro.natureza !== 'todos')) return [];
  const referencias = alertas.map(referenciaFiltro);
  const ids = new Set(filtrarCelulas(referencias, { ...filtro, tipo: 'todos' }, ctx, ignorar).map(c => c.id));
  return alertas.filter(a => ids.has(a.id));
}

/** Facet counts share distinct products with the changes; alerts never become selectable cells. */
export function contarOpcoesComAlertasNf(celulas: CelulaCatalogo[], alertas: AlertaNfCatalogo[], filtro: FiltroCatalogo, ctx: ContextoAlertas, d: DimensaoCatalogo) {
  if (d === 'natureza') return contarOpcoes(celulas, filtro, ctx, d);
  const grupos: Record<string, { codigos: Set<string>; celulas: number }> = {};
  const adicionar = (valor: string, codigo: string) => {
    const grupo = grupos[valor] ??= { codigos: new Set(), celulas: 0 };
    grupo.codigos.add(codigo); grupo.celulas++;
  };
  for (const c of filtrarCelulas(celulas, filtro, ctx, d)) adicionar(valorDimensao(c, d, ctx), c.cod_cadastro);
  for (const a of filtrarAlertasNf(alertas, filtro, ctx, d)) adicionar(d === 'tipo' ? 'alerta_nf' : valorDimensao(referenciaFiltro(a), d, ctx), a.cod_cadastro);
  return Object.fromEntries(Object.entries(grupos).map(([valor, g]) => [valor, { produtos: g.codigos.size, celulas: g.celulas }]));
}

export function integrarAlertasNf(produtos: ProdutoRevisao[], alertas: AlertaNfCatalogo[]) {
  const grupos = new Map(produtos.map(p => [p.codigo, { ...p, alertas: [] as AlertaNfCatalogo[] }]));
  for (const a of alertas) {
    const p = grupos.get(a.cod_cadastro) ?? { codigo: a.cod_cadastro, nome: a.nome, celulas: [], alertas: [] };
    p.alertas.push(a); grupos.set(p.codigo, p);
  }
  return [...grupos.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

export function colunasComAlertasNf<T extends { campo: string; rotulo: string; bloco: string; ordem: number }>(colunas: T[], matriz: T[], quantidade: number): (T | { campo: string; rotulo: string; bloco: string; ordem: number })[] {
  if (!quantidade || colunas.some(c => c.campo === 'ncm')) return colunas;
  return [...colunas, matriz.find(c => c.campo === 'ncm') ?? { campo: 'ncm', rotulo: 'NCM', bloco: 'fiscal_fisico', ordem: 10 }].sort((a, b) => posicaoBloco(a.bloco) - posicaoBloco(b.bloco) || a.bloco.localeCompare(b.bloco) || a.ordem - b.ordem);
}
