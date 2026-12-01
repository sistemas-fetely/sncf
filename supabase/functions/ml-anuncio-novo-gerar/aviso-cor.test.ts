import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { avisoCor } from './aviso-cor.ts';

Deno.test('cor igual com diferenças de acento, caixa e espaços nas pontas não avisa', () => {
  assertEquals(avisoCor({ nome_comercial: 'Vela Le Moment, 12 cm, cor Lumière Cristal (6un.)', cor_nome: '  LUMIERE CRISTAL  ' }), null);
});
Deno.test('Lumière Cristal × Lumière Pop Oro avisa sem corrigir os valores', () => {
  const produto = { nome_comercial: 'Vela Decorativa Le Moment, 12 cm, cor Lumière Pop Oro (6un.)', cor_nome: 'Lumière Cristal' };
  assertEquals(avisoCor(produto), "Cor (Nome) 'Lumière Cristal' não bate com a cor do nome 'Lumière Pop Oro' — vai nascer fora do grupo");
  assertEquals(produto.cor_nome, 'Lumière Cristal');
});
Deno.test('nome sem trecho vírgula-cor não avisa', () => {
  assertEquals(avisoCor({ nome_comercial: 'Vela Le Moment Lumière Pop Oro (6un.)', cor_nome: 'Lumière Cristal' }), null);
});
Deno.test('outro segmento entre cor e embalagem não vira parte da cor', () => {
  assertEquals(avisoCor({ nome_comercial: 'Vela, cor Frosted Metallic Rose Gold, 5 cm (6un.)', cor_nome: 'Frosted Metallic Rose Gold' }), null);
});
Deno.test('cor_nome vazio ou nulo e nome com cor avisa', () => {
  const nome_comercial = 'Vela, cor Lumière Pop Oro (6un.)';
  for (const cor_nome of [null, '', '   ']) {
    assertEquals(avisoCor({ nome_comercial, cor_nome }), `Cor (Nome) '${cor_nome ?? ''}' não bate com a cor do nome 'Lumière Pop Oro' — vai nascer fora do grupo`);
  }
});
Deno.test('nome nulo não avisa', () => {
  assertEquals(avisoCor({ nome_comercial: null, cor_nome: 'Lumière Cristal' }), null);
});