import { describe, expect, it } from 'vitest';
import { chaveCelula, lotesCelulas, regraCelula, type CelulaDivergencia } from './divergenciasGrade';
const c = (sku: string, campo: string): CelulaDivergencia => ({ sku, campo, cod_cadastro: sku, nome_comercial: null, fase: 'ativo', colecao: null, rotulo_campo: campo, valor_destino: '84', valor_sncf: '92' });
describe('seleção por célula de Divergências', () => {
  it('não junta campos de SKUs com escolhas distintas', () => {
    expect(lotesCelulas([c('A', 'pesoBruto'), c('B', 'preco')], 'bling')).toEqual([{ skus: ['A'], campos: ['pesoBruto'] }, { skus: ['B'], campos: ['preco'] }]);
  });
  it('agrupa só conjuntos iguais, sem duplicar campo', () => {
    expect(lotesCelulas([c('A', 'gtin'), c('A', 'preco'), c('A', 'gtin'), c('B', 'preco'), c('B', 'gtin')], 'bling')).toEqual([{ skus: ['A', 'B'], campos: ['gtin', 'preco'] }]);
  });
  it('limita cada leva Bling a 20 SKUs', () => { expect(lotesCelulas(Array.from({ length: 41 }, (_, i) => c(String(i), 'preco')), 'bling').map(l => l.skus.length)).toEqual([20, 20, 1]); });
  it('limita cada leva Shopify a 50 SKUs', () => { expect(lotesCelulas(Array.from({ length: 101 }, (_, i) => c(String(i), 'Preço')), 'shopify').map(l => l.skus.length)).toEqual([50, 50, 1]); });
  it('cada campo é uma seleção independente', () => { expect(chaveCelula(c('A', 'gtin'))).not.toBe(chaveCelula(c('A', 'preco'))); });
  it('preserva a regra de medidas separada de cadastro', () => { expect(regraCelula('bling', 'pesoBruto')).toBe('bling_medidas_diferem'); expect(regraCelula('bling', 'preco')).toBe('bling_cadastro_difere'); expect(regraCelula('shopify', 'Peso (g)')).toBe('shopify_cadastro_difere'); });
});