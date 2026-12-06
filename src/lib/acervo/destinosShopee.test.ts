import { describe, expect, it } from 'vitest';
import { correspondeCartaoShopee, itensGeracaoShopee } from './destinosShopee';

const l = (sku: string, bloqueios: string[] = [], ja_gerado_em: string | null = null) => ({ sku, bloqueios, ja_gerado_em });
const linhas = [l('A'), l('B', ['sem foto da variante']), l('C', [], '2026-12-06T20:00:00Z'), l('D', ['sem preço'], '2026-12-06T20:00:00Z')];

describe('cartões Shopee', () => {
  it('classifica prontos, bloqueados e já gerados', () => {
    const conta = (c: string) => linhas.filter(x => correspondeCartaoShopee(x, c)).map(x => x.sku);
    expect(conta('todos')).toEqual(['A', 'B', 'C', 'D']);
    expect(conta('prontos')).toEqual(['A']);
    expect(conta('bloqueados')).toEqual(['B', 'D']);
    expect(conta('gerados')).toEqual(['C', 'D']);
  });
  it('gera só os marcados sem bloqueio, inclusive já gerados (regerar)', () => {
    expect(itensGeracaoShopee(linhas, new Set(['A', 'B', 'C', 'X']))).toEqual([{ sku: 'A' }, { sku: 'C' }]);
  });
});
