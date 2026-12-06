import { describe, expect, it } from 'vitest';
import { classificarHistoricoMl, correspondeCartaoMl, recortarSelecaoMl, itensGeracaoMl } from './destinosMl';

const produto = { sku: 'SKU', codigo_externo: 'EXT', cod_cadastro: '001' };
const anuncio = (id: number, sku: string | null, cod_cadastro: string | null, sumiu_em: string | null) => ({ id, sku, cod_cadastro, sumiu_em });
describe('cartões de Destinos ML', () => {
  it('nunca anunciado só quando nenhuma identidade tem histórico', () => {
    expect(classificarHistoricoMl(produto, [])).toEqual({ nunca_anunciado: true, sumiu_em: null });
    for (const chave of ['SKU', 'EXT', '001']) {
      expect(classificarHistoricoMl(produto, [anuncio(1, chave, null, null)]).nunca_anunciado).toBe(false);
      expect(classificarHistoricoMl(produto, [anuncio(1, null, chave, null)]).nunca_anunciado).toBe(false);
    }
  });
  it('sumiu no reset exige histórico desaparecido e nenhum ativo', () => {
    const sumido = anuncio(1, 'EXT', null, '2026-11-29T12:00:00Z');
    expect(classificarHistoricoMl(produto, [sumido]).sumiu_em).toBe(sumido.sumiu_em);
    expect(classificarHistoricoMl(produto, [sumido, anuncio(2, null, '001', null)]).sumiu_em).toBeNull();
    expect(classificarHistoricoMl(produto, [anuncio(3, 'OUTRO', null, sumido.sumiu_em)]).nunca_anunciado).toBe(true);
  });
  it('foto e descrição são cartões independentes do histórico', () => {
    const linha = { nunca_anunciado: true, sumiu_em: null, tem_foto: false, tem_descricao: false };
    expect(['todos', 'nunca', 'foto', 'descricao'].map(c => correspondeCartaoMl(linha, c))).toEqual([true, true, true, true]);
    expect(correspondeCartaoMl(linha, 'reset')).toBe(false);
    expect(correspondeCartaoMl({ ...linha, tem_foto: true }, 'foto')).toBe(false);
    expect(correspondeCartaoMl({ ...linha, tem_descricao: true }, 'descricao')).toBe(false);
  });
});
describe('recorte do gerador ML', () => {
  const linhas = [{ sku: 'A' }, { sku: 'B' }, { sku: 'C' }];
  it('sem seleção mantém a lista e as marcações atuais', () => {
    expect(recortarSelecaoMl(linhas, [])).toBe(linhas);
    expect(itensGeracaoMl(linhas, new Set(['A', 'B']), [])).toEqual(linhas.slice(0, 2));
  });
  it('seleção limita o payload mesmo com marcações antigas fora dela', () => {
    expect(itensGeracaoMl(linhas, new Set(['A', 'B', 'C']), ['B'])).toEqual([{ sku: 'B' }]);
    expect(recortarSelecaoMl(linhas, ['B', 'INEXISTENTE'])).toEqual([{ sku: 'B' }]);
  });
});