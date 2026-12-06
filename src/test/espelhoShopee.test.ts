import { describe, it, expect } from 'vitest';
import { correspondeEspelho, type AnuncioEspelho } from '@/lib/acervo/espelhoShopee';
const a = (o: Partial<AnuncioEspelho>): AnuncioEspelho => ({ id: 1, titulo: null, sku: 'X', cod_cadastro: '1', preco: 10, preco_esperado: 10, no_ar: true, sem_vinculo: false, preco_diferente: false, ...o });
describe('cartões do espelho Shopee', () => {
  it('sem vínculo inclui anúncio fora do ar', () => expect(correspondeEspelho(a({ no_ar: false, sem_vinculo: true }), 'sem_vinculo')).toBe(true));
  it('preço diferente só conta anúncio no ar', () => {
    expect(correspondeEspelho(a({ preco_diferente: true }), 'preco_diferente')).toBe(true);
    expect(correspondeEspelho(a({ preco_diferente: true, no_ar: false }), 'preco_diferente')).toBe(false);
  });
  it('no ar', () => expect(correspondeEspelho(a({ no_ar: false }), 'no_ar')).toBe(false));
});
