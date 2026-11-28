import { describe, expect, it } from 'vitest';
import { planejarCamposShopify, mesclarVarianteEspelho } from '../../supabase/functions/corrigir-produto-shopify/campos';
const ficha = { preco_varejo: 12, ean: '7891234567890', peso_g: 92, marca: 'Fetely' };
const variante = { id: 'gid://shopify/ProductVariant/123', sku: 'ANTIGO', barcode: '7890000000000', price: '10.00', inventoryItem: { measurement: { weight: { unit: 'GRAMS', value: 84 } } }, product: { vendor: 'Outro', marca: { value: 'Outro' } } };
describe('Shopify: apenas campos selecionados entram nos planos', () => {
  it('Peso (g) não envia preço, EAN, SKU ou marca', () => {
    const p = planejarCamposShopify(ficha, variante, '02000', ['Peso (g)']);
    expect(p.inputVar).toEqual({ id: variante.id, inventoryItem: { measurement: { weight: { unit: 'GRAMS', value: 92 } } } });
    expect(p.produto).toEqual({}); expect(p.de_para).toEqual([{ campo: 'Peso (g)', shopify: 84, novo: 92 }]);
  });
  it('Preço não entra no plano de produto nem muda inventário', () => {
    const p = planejarCamposShopify(ficha, variante, '02000', ['Preço']);
    expect(p.inputVar).toEqual({ id: variante.id, price: '12.00' }); expect(p.produto).toEqual({}); expect(p.de_para.map(d => d.campo)).toEqual(['Preço']); expect(p.peso_g).toBeUndefined();
  });
  it('Código de barras seleciona só o EAN', () => { expect(planejarCamposShopify(ficha, variante, '02000', ['Código de barras']).inputVar).toEqual({ id: variante.id, barcode: '7891234567890' }); });
  it('SKU do anúncio seleciona só o SKU', () => { expect(planejarCamposShopify(ficha, variante, '02000', ['SKU do anúncio']).inputVar).toEqual({ id: variante.id, inventoryItem: { sku: '02000' } }); });
  it('Marca seleciona as duas marcas', () => { const p = planejarCamposShopify(ficha, variante, '02000', ['Marca']); expect(p.produto).toEqual({ vendor: 'Fetely', marca: 'Fetely' }); expect(p.de_para.map(d => d.campo)).toEqual(['Marca (fabricante)', 'Marca (metacampo)']); });
  it('Marca fabricante não altera metacampo', () => { expect(planejarCamposShopify(ficha, variante, '02000', ['Marca (fabricante)']).produto).toEqual({ vendor: 'Fetely' }); });
  it('Marca metacampo não altera fabricante', () => { expect(planejarCamposShopify(ficha, variante, '02000', ['Marca (metacampo)']).produto).toEqual({ marca: 'Fetely' }); });
  it('lista vazia não autoriza alterações', () => { const p = planejarCamposShopify(ficha, variante, '02000', []); expect(p.de_para).toEqual([]); expect(p.inputVar).toEqual({ id: variante.id }); expect(p.produto).toEqual({}); });
  it('sem campos mantém os seis campos do legado', () => { expect(planejarCamposShopify(ficha, variante, '02000').de_para.map(d => d.campo)).toEqual(['Preço', 'Código de barras', 'SKU do anúncio', 'Peso (g)', 'Marca (fabricante)', 'Marca (metacampo)']); });
  it('preserva tolerância de peso de 1g', () => { expect(planejarCamposShopify({ ...ficha, peso_g: 85 }, variante, '02000', ['Peso (g)']).de_para).toEqual([]); });
  it('o espelho troca só o campo confirmado e preserva outras variantes', () => {
    const antigas = [{ id: 123, price: '10.00', barcode: '7890000000000', sku: 'ANTIGO', option1: 'Azul' }, { id: 456, price: '7.00' }];
    expect(mesclarVarianteEspelho(antigas, variante, { price: '12.00' }, ['Preço'])).toEqual([{ ...antigas[0], price: '12.00' }, antigas[1]]);
  });
  it('espelho ausente falha em vez de confirmar silenciosamente', () => { expect(() => mesclarVarianteEspelho([], variante, {}, ['Preço'])).toThrow('Variante 123 ausente'); });
});