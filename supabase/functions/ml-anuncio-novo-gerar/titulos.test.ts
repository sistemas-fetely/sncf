import { assertEquals } from 'jsr:@std/assert@1';
import { nomeSemCor, tituloIndividual, titulosDosProdutos, type ProdutoTitulo } from './titulos.ts';
const azul: ProdutoTitulo = { sku: '01010', categoria_path: 'Velas', nome_comercial: 'Vela Frost Glow Nº 0, cor Plain Blue, 5 cm (1un.)', nome_comercial_ml: null, grupo: 'Vela', colecao: 'Frost Glow', cor: 'Azul', cor_nome: 'Plain Blue', qtd_kit: 1, tamanho_numero: '5 cm' };
const verde: ProdutoTitulo = { ...azul, sku: '01020', nome_comercial: 'Vela Frost Glow Nº 0, cor Plain Green, 5 cm (1un.)', cor: 'Verde', cor_nome: 'Plain Green' };
Deno.test('nome Meli preenchido tem prioridade e conserva o texto', () => {
  assertEquals(tituloIndividual({ ...azul, nome_comercial_ml: 'Vela especial Fetély' }), { titulo: 'Vela especial Fetély', origem: 'Meli', aviso: null });
});
Deno.test('01010 +01020 usam nome comercial sem o segmento da cor e mesmo título', () => {
  const r = titulosDosProdutos([azul, verde], true);
  assertEquals([...r.values()].map(x => x.titulo), ['Vela Frost Glow Nº 0, 5 cm (1un.)', 'Vela Frost Glow Nº 0, 5 cm (1un.)']);
  assertEquals([...r.values()].map(x => x.origem), ['comercial', 'comercial']);
});
Deno.test('família de uma cor e agrupar desligado conservam o nome inteiro', () => {
  assertEquals(titulosDosProdutos([azul], true).get(azul.sku)?.titulo, azul.nome_comercial);
  assertEquals(titulosDosProdutos([azul, verde], false).get(verde.sku)?.titulo, verde.nome_comercial);
});
Deno.test('cor entre vírgulas aceita acento/caixa e Metalic × Metallic, preservando medidas', () => {
  assertEquals(nomeSemCor({ ...azul, nome_comercial: 'Vela, Rose Ouro Metalic, 5 cm (1un.)', cor_nome: 'Rosé Ouro Metallic' }), 'Vela, 5 cm (1un.)');
});
Deno.test('Taça Floréale acima de 60 cai para resumido sem truncar', () => {
  const p = { ...azul, grupo: 'Taça', colecao: 'Floréale Glass', cor: 'Vermelho e Verde', tamanho_numero: '90 ml', qtd_kit: 4, nome_comercial: 'Taça de Champagne Reutilizável Floréale Glass, 90 ml, Vermelho e Verde (4un.)' };
  assertEquals(tituloIndividual(p), { titulo: 'Taça Floréale Glass Vermelho e Verde - 90ml - 4un - Fetély', origem: 'resumido', aviso: null });
});
Deno.test('família com Meli diferentes usa regra comercial comum e avisa', () => {
  const r = titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Vela Azul ML' }, { ...verde, nome_comercial_ml: 'Vela Verde ML' }], true);
  assertEquals([...r.values()], Array(2).fill({ titulo: 'Vela Frost Glow Nº 0, 5 cm (1un.)', origem: 'comercial', aviso: 'nome Meli diferente entre as cores — usando comercial' }));
});
Deno.test('Meli presente em só uma cor não separa família; comercial divergente cai para resumo comum', () => {
  const r = titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Nome ML' }, { ...verde, nome_comercial: 'Vela Frost Glow Nº 0, cor Verde, Outro texto' }], true);
  assertEquals([...r.values()], Array(2).fill({ titulo: 'Vela Frost Glow Nº 0 - 5cm - 1un - Fetély', origem: 'resumido', aviso: 'nome Meli diferente entre as cores — usando resumido' }));
});
Deno.test('Meli idêntico em todas as cores vence e não avisa', () => {
  assertEquals([...titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Vela ML' }, { ...verde, nome_comercial_ml: 'Vela ML' }], true).values()], Array(2).fill({ titulo: 'Vela ML', origem: 'Meli', aviso: null }));
});
Deno.test('nome comercial com 60 cabe, com 61 usa resumo', () => {
  assertEquals(tituloIndividual({ ...azul, nome_comercial: 'x'.repeat(60) }).origem, 'comercial');
  assertEquals(tituloIndividual({ ...azul, nome_comercial: 'x'.repeat(61) }).origem, 'resumido');
});