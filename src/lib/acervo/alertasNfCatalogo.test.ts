import { describe, expect, it } from 'vitest';
import { colunasComAlertasNf, contarOpcoesComAlertasNf, filtrarAlertasNf, integrarAlertasNf, lerAlertasNf } from './alertasNfCatalogo';
import { celulaSelecionavel, planoCatalogo, type CelulaCatalogo } from './revisaoCatalogo';
const linha = { linha_id: 'alerta', sku: 'SKU/01878', cod_cadastro: '01878', nome_comercial: 'Garfo', valor_destino: 'NF 56600: 3923.30.90 → cadastro: 3924.10.00' };
const a = lerAlertasNf([linha], [])[0];
const filtro = { campo: 'todos', tipo: 'todos', busca: '', natureza: 'todos' };
const ctx = { nomes: { '01878': 'Garfo' }, blocoDe: { ncm: 'fiscal_fisico' }, info: { '01878': { colecao: 'Lavoire', linha: 'Talheres', fase: 'ativo' } } };
describe('alertas NCM da grade do catálogo', () => {
  it('confirma apenas o par inteiro; outra NF ou NCM alterado volta', () => {
    expect(lerAlertasNf([linha], [a])).toEqual([]);
    expect(lerAlertasNf([linha], [{ ...a, nf_numero: '56601' }])).toHaveLength(1);
    expect(lerAlertasNf([linha], [{ ...a, ncm_nf: '3924.10.00' }])).toHaveLength(1);
    expect(lerAlertasNf([{ ...linha, valor_destino: 'NF 56600: 3923.30.90 → cadastro: 3924.90.00' }], [a])).toHaveLength(1);
  });
  it('facetas incluem alertas sem mudar sua natureza para mudança', () => {
    expect(contarOpcoesComAlertasNf([], [a], filtro, ctx, 'colecoes')).toEqual({ Lavoire: { produtos: 1, celulas: 1 } });
    expect(contarOpcoesComAlertasNf([], [a], { ...filtro, tipo: 'mudanca' }, ctx, 'tipo')).toEqual({ alerta_nf: { produtos: 1, celulas: 1 } });
    expect(contarOpcoesComAlertasNf([], [a], filtro, ctx, 'natureza')).toEqual({});
  });
  it('dados inválidos falham em vez de esconder alerta', () => {
    expect(() => lerAlertasNf([{ ...linha, valor_destino: 'inválido' }], [])).toThrow('detalhe válido');
  });
  it('cria produto e coluna NCM mesmo sem mudança na leitura', () => {
    const produtos = integrarAlertasNf([], [a]);
    expect(produtos[0]).toMatchObject({ codigo: '01878', celulas: [], alertas: [a] });
    expect(colunasComAlertasNf([], [], 1)).toEqual([{ campo: 'ncm', rotulo: 'NCM', bloco: 'fiscal_fisico', ordem: 10 }]);
    expect(colunasComAlertasNf([], [], 0)).toEqual([]);
  });
  it('alertas nunca entram na seleção, aplicar ou descartar, inclusive com mudança NCM no mesmo produto', () => {
    const c: CelulaCatalogo = { id: 'mudanca', cod_cadastro: '01878', campo: 'ncm', tipo: 'mudanca', dono: 'operacoes', status: 'pendente', leitura_id: 'l', erro: null, escolha: null, resolvido_em: null, resolvido_por: null, valor_base: null, valor_sistema: 'a', valor_planilha: 'b' };
    const p = integrarAlertasNf([{ codigo: '01878', nome: 'Garfo', celulas: [c] }], [a])[0];
    const selecionaveis = p.celulas.filter(c => celulaSelecionavel(c));
    expect(selecionaveis).toEqual([c]);
    expect(planoCatalogo(selecionaveis, 'aplicar', {})).toEqual({ sncf: [], fop: ['mudanca'] });
    expect(planoCatalogo(selecionaveis, 'descartar', {}).sncf[0].ids).toEqual(['mudanca']);
    expect(integrarAlertasNf([], [a])[0].celulas.filter(c => celulaSelecionavel(c))).toEqual([]);
  });
  it('respeita busca, bloco, campo, dono, fase, coleção e tipo separado', () => {
    expect(filtrarAlertasNf([a], filtro, ctx)).toEqual([a]);
    for (const f of [{ busca: 'Velas' }, { bloco: 'comercial' }, { campo: 'cest' }, { dono: 'produto' }, { fase: 'pre_venda' }, { colecoes: 'Outra' }, { tipo: 'mudanca' }, { natureza: 'alterar' }]) expect(filtrarAlertasNf([a], { ...filtro, ...f }, ctx)).toEqual([]);
    expect(filtrarAlertasNf([a], { ...filtro, tipo: 'alerta_nf', busca: '1878', colecoes: 'Lavoire' }, ctx)).toEqual([a]);
  });
});
