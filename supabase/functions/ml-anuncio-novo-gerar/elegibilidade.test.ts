import { assertEquals } from 'jsr:@std/assert@1';
import { auditoriaReset, carregarElegiveis, type Elegivel } from './elegibilidade.ts';
const produto = (sku: string, categoria_path = 'Velas'): Elegivel => ({ sku, cod_cadastro: sku, categoria_path, valores: {} });
Deno.test('sem reset preserva a lista normal e não busca produtos do reset', async () => {
  const chamadas: boolean[] = [];
  const r = await carregarElegiveis(false, async modo => { chamadas.push(modo); return [produto('01010')]; }, c => c === 'Velas');
  assertEquals(chamadas, [false]); assertEquals(r.elegiveis.map(p => p.sku), ['01010']); assertEquals(r.normalTotal, 1); assertEquals(r.adicionais, 0);
});
Deno.test('reset inclui todos os elegíveis da RPC sem filtrar os já anunciados', async () => {
  const r = await carregarElegiveis(true, async modo => modo ? [produto('01010'), produto('01020'), produto('02000', 'Pratos')] : [produto('01010')], c => c === 'Velas');
  assertEquals(r.elegiveis.map(p => p.sku), ['01010', '01020']); assertEquals(r.normalTotal, 1); assertEquals(r.adicionais, 1);
});
Deno.test('trilha de reset identifica modo, quem e quando; normal não inventa reset', () => {
  assertEquals(auditoriaReset(true, 'operador', '2026-11-30T00:34:00.000Z'), { modo_reset: true, reset_por: 'operador', reset_em: '2026-11-30T00:34:00.000Z' });
  assertEquals(auditoriaReset(false, 'operador', '2026-11-30T00:34:00.000Z'), { modo_reset: false, reset_por: null, reset_em: null });
});