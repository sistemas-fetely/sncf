import { assertEquals } from 'jsr:@std/assert@1';
import { selecionarAlvos } from './alvos.ts';

const produto = { cod_cadastro: '01588', sku: 'VELBASMED.LM.12/01588', codigo_externo: 'EXT-01588' };
Deno.test('para_sku preserva origem cadastro e destino SKU completo', () => {
  assertEquals(selecionarAlvos([produto], [{ sku: '01588', bling_produto_id: 1 }], 'para_sku').alvos,
    [{ cod: '01588', de: '01588', para: 'VELBASMED.LM.12/01588', id: 1 }]);
});
Deno.test('para_externo seleciona SKU completo e usa codigo_externo, nunca cadastro', () => {
  assertEquals(selecionarAlvos([produto], [{ sku: produto.sku, bling_produto_id: 2 }], 'para_externo').alvos,
    [{ cod: '01588', de: produto.sku, para: 'EXT-01588', id: 2 }]);
});
for (const sentido of ['para_sku', 'para_externo'] as const) {
  Deno.test(`${sentido}: destino existente pula o alvo`, () => {
    const de = sentido === 'para_sku' ? produto.cod_cadastro : produto.sku;
    const para = sentido === 'para_sku' ? produto.sku : produto.codigo_externo;
    const r = selecionarAlvos([produto], [{ sku: de, bling_produto_id: 1 }, { sku: para, bling_produto_id: 2 }], sentido);
    assertEquals(r.alvos, []);
    assertEquals(r.itens[0].resultado, 'pulado');
    assertEquals(r.itens[0].para, para);
  });
}
Deno.test('para_externo ignora legado, externo vazio, cache só de cadastro e cods fora da seleção', () => {
  const cache = [{ sku: produto.sku, bling_produto_id: 1 }];
  assertEquals(selecionarAlvos([{ ...produto, codigo_externo: produto.sku }], cache, 'para_externo').alvos, []);
  assertEquals(selecionarAlvos([{ ...produto, codigo_externo: null }], cache, 'para_externo').alvos, []);
  assertEquals(selecionarAlvos([produto], [{ sku: produto.cod_cadastro, bling_produto_id: 1 }], 'para_externo').alvos, []);
  assertEquals(selecionarAlvos([produto], cache, 'para_externo', ['01000']).alvos, []);
  assertEquals(selecionarAlvos([produto], cache, 'para_externo', ['01588']).alvos.length, 1);
});