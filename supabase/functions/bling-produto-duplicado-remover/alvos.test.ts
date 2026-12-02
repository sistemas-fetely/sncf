import { assertEquals } from 'jsr:@std/assert@1';
import { selecionarAlvos, motivoSaldo } from './alvos.ts';

const produto = { cod_cadastro: '01588', sku: 'VELBASMED.LM.12/01588', codigo_externo: '01588' };
const cache = [{ sku: produto.sku, bling_produto_id: 1 }, { sku: produto.codigo_externo, bling_produto_id: 2 }];
Deno.test('duplicado interno com par externo é alvo; card externo nunca é alvo', () => {
  assertEquals(selecionarAlvos([produto], cache), [{ cod_cadastro: '01588', bling_produto_id: 1, codigo: produto.sku }]);
});
Deno.test('sem par externo é ignorado', () => {
  assertEquals(selecionarAlvos([produto], cache.slice(0, 1)), []);
});
Deno.test('legado, externo vazio e par com o mesmo ID são ignorados', () => {
  assertEquals(selecionarAlvos([{ ...produto, codigo_externo: produto.sku }], cache), []);
  assertEquals(selecionarAlvos([{ ...produto, codigo_externo: null }], cache), []);
  assertEquals(selecionarAlvos([produto], [cache[0], { ...cache[1], bling_produto_id: 1 }]), []);
});
Deno.test('cods filtra cadastro e alvo repetido só aparece uma vez', () => {
  assertEquals(selecionarAlvos([produto], cache, ['01000']), []);
  assertEquals(selecionarAlvos([produto, produto], cache, ['01588']).length, 1);
});
Deno.test('saldo zero é permitido; saldo positivo, negativo, ausente ou inválido é pulado', () => {
  assertEquals(motivoSaldo(0), null);
  assertEquals(motivoSaldo(5), 'Saldo virtual total no Bling: 5 (exige zero)');
  assertEquals(motivoSaldo(-1), 'Saldo virtual total no Bling: -1 (exige zero)');
  for (const valor of [undefined, null, '', '0', NaN]) {
    assertEquals(motivoSaldo(valor), 'Saldo virtual total ausente ou inválido no Bling');
  }
});
Deno.test('permitir_saldo libera apenas saldo positivo válido e preserva demais guardas', () => {
  assertEquals(motivoSaldo(5, false), 'Saldo virtual total no Bling: 5 (exige zero)');
  assertEquals(motivoSaldo(5, true), null);
  assertEquals(motivoSaldo(0, true), null);
  assertEquals(motivoSaldo(-1, true), 'Saldo virtual total no Bling: -1 (exige zero)');
  assertEquals(motivoSaldo(undefined, true), 'Saldo virtual total ausente ou inválido no Bling');
});