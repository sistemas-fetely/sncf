import { assertEquals } from 'jsr:@std/assert@1';
import { bloqueioTitulo, nomeSemCor, tituloIndividual, titulosDosProdutos, identidadeFamilia, bloqueiosAgrupamentoNao, AVISO_SIM_SOZINHO, type ProdutoTitulo } from './titulos.ts';
const azul: ProdutoTitulo = { sku: '01010', categoria_path: 'Velas', nome_comercial: 'NÃO usar comercial', nome_operacional: 'Vela Frost Glow Nº 0, cor Plain Blue, 5 cm (1un.)', nome_comercial_ml: null, grupo: 'Vela', colecao: 'Frost Glow', cor: 'Azul', cor_nome: 'Plain Blue', qtd_kit: 1, tamanho_numero: '5 cm' };
const verde: ProdutoTitulo = { ...azul, sku: '01020', nome_operacional: 'Vela Frost Glow Nº 0, cor Plain Green, 5 cm (1un.)', cor: 'Verde', cor_nome: 'Plain Green' };
Deno.test('nome Meli preenchido tem prioridade e conserva o texto', () => {
  assertEquals(tituloIndividual({ ...azul, nome_comercial_ml: 'Vela especial Fetély' }), { titulo: 'Vela especial Fetély', origem: 'Meli', aviso: null });
});
Deno.test('01010 +01020 usam nome comercial sem o segmento da cor e mesmo título', () => {
  const r = titulosDosProdutos([azul, verde], true);
  assertEquals([...r.values()].map(x => x.titulo), ['Vela Frost Glow Nº 0, 5 cm (1un.)', 'Vela Frost Glow Nº 0, 5 cm (1un.)']);
  assertEquals([...r.values()].map(x => x.origem), ['XPM-Bling', 'XPM-Bling']);
});
Deno.test('família de uma cor e agrupar desligado conservam o nome inteiro', () => {
  assertEquals(titulosDosProdutos([azul], true).get(azul.sku)?.titulo, azul.nome_operacional);
  assertEquals(titulosDosProdutos([azul, verde], false).get(verde.sku)?.titulo, verde.nome_operacional);
});
Deno.test('cor entre vírgulas aceita acento/caixa e Metalic × Metallic, preservando medidas', () => {
  assertEquals(nomeSemCor({ ...azul, nome_operacional: 'Vela, Rose Ouro Metalic, 5 cm (1un.)', cor_nome: 'Rosé Ouro Metallic' }), 'Vela, 5 cm (1un.)');
});
Deno.test('Taça Floréale acima de 60 conserva nome e bloqueia sem truncar', () => {
  const p = { ...azul, grupo: 'Taça', colecao: 'Floréale Glass', cor: 'Vermelho e Verde', tamanho_numero: '90 ml', qtd_kit: 4, nome_operacional: 'Taça de Champagne Reutilizável Floréale Glass, 90 ml, Vermelho e Verde (4un.)' };
  assertEquals(tituloIndividual(p), { titulo: p.nome_operacional, origem: 'XPM-Bling', aviso: null });
  assertEquals(bloqueioTitulo(tituloIndividual(p).titulo), `nome com ${Array.from(p.nome_operacional).length} caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo`);
});
Deno.test('família com Meli diferentes usa regra comercial comum e avisa', () => {
  const r = titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Vela Azul ML' }, { ...verde, nome_comercial_ml: 'Vela Verde ML' }], true);
  assertEquals([...r.values()], Array(2).fill({ titulo: 'Vela Frost Glow Nº 0, 5 cm (1un.)', origem: 'XPM-Bling', aviso: 'nome Meli diferente entre as cores — usando XPM-Bling' }));
});
Deno.test('nomes operacionais diferentes após remover variação são anúncios separados', () => {
  const outro = { ...verde, nome_operacional: 'Vela Frost Glow Nº 0, cor Plain Green, Outro texto' };
  const r = titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Nome ML' }, outro], true);
  assertEquals(r.get(azul.sku)?.titulo, 'Nome ML');
  assertEquals(r.get(verde.sku)?.titulo, outro.nome_operacional);
});
Deno.test('Jingle Pop remove estampa final preservando 16 cm e 10un', () => {
  const a = { ...azul, sku: '02170', nome_operacional: 'Guardanapo Quadrado Jingle Pop, 16 cm, Listras e Estrela (10un.)', cor_nome: 'Jingle Pop', estampa: 'Listras e Estrela' };
  const b = { ...a, sku: '02171', nome_operacional: 'Guardanapo Quadrado Jingle Pop, 16 cm, Disco (10un.)', estampa: 'Disco' };
  assertEquals([...titulosDosProdutos([a,b], true).values()].map(x => x.titulo), Array(2).fill('Guardanapo Quadrado Jingle Pop, 16 cm (10un.)'));
});
Deno.test('Meli idêntico em todas as cores vence e não avisa', () => {
  assertEquals([...titulosDosProdutos([{ ...azul, nome_comercial_ml: 'Vela ML' }, { ...verde, nome_comercial_ml: 'Vela ML' }], true).values()], Array(2).fill({ titulo: 'Vela ML', origem: 'Meli', aviso: null }));
});
Deno.test('nome com 60 cabe, com 61 bloqueia sem resumo', () => {
  assertEquals(tituloIndividual({ ...azul, nome_operacional: 'x'.repeat(60) }).origem, 'XPM-Bling');
  assertEquals(bloqueioTitulo(tituloIndividual({ ...azul, nome_operacional: 'x'.repeat(60) }).titulo), null);
  assertEquals(bloqueioTitulo(tituloIndividual({ ...azul, nome_operacional: 'x'.repeat(61) }).titulo), "nome com 61 caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo");
});
Deno.test('título comercial comum longo bloqueia todas as cores da família', () => {
  const nome = 'Vela Frost Glow Nº 0 ' + 'x'.repeat(61);
  const r = titulosDosProdutos([{ ...azul, nome_operacional: nome + ', cor Plain Blue' }, { ...verde, nome_operacional: nome + ', cor Plain Green' }], true);
  assertEquals([...r.values()].map(x => x.titulo), [nome, nome]);
  assertEquals([...r.values()].every(x => !!bloqueioTitulo(x.titulo)), true);
});
Deno.test('Agrupamento Sim: agrupa só com outros Sim do mesmo nome Meli; sozinho gera com aviso', () => {
  const a = { ...azul, nome_comercial_ml: 'Vela Frost Glow 5cm', agrupamento_meli: true };
  const v = { ...verde, nome_comercial_ml: 'Vela Frost Glow 5cm', agrupamento_meli: true };
  const outro = { ...verde, sku: '01030', nome_comercial_ml: 'Vela Frost Glow 5cm', agrupamento_meli: null };
  assertEquals(identidadeFamilia(a), identidadeFamilia(v));
  assertEquals(identidadeFamilia(a) === identidadeFamilia(outro), false);
  const r = titulosDosProdutos([a, v], true);
  assertEquals([r.get(a.sku)?.titulo, r.get(v.sku)?.titulo], ['Vela Frost Glow 5cm', 'Vela Frost Glow 5cm']);
  assertEquals(titulosDosProdutos([a], true).get(a.sku)?.aviso, AVISO_SIM_SOZINHO);
});
Deno.test('Agrupamento Não: fica sozinho e bloqueia título igual ao de outro elegível', () => {
  const a = { ...azul, cod_cadastro: '01010', nome_comercial_ml: 'Vela X', agrupamento_meli: false };
  const v = { ...verde, cod_cadastro: '01020', nome_comercial_ml: 'Vela X', agrupamento_meli: false };
  assertEquals(identidadeFamilia(a), 'produto:01010');
  const titulos = new Map([[a.sku, 'Vela X'], [v.sku, 'vela x ']]);
  assertEquals(bloqueiosAgrupamentoNao([a, v], titulos).get(a.sku), 'Agrupamento = Não, mas o nome é igual ao do produto 01020; diferencie o Nome Comercial - Meli');
  assertEquals(bloqueiosAgrupamentoNao([a, { ...v, agrupamento_meli: true }], titulos).has(v.sku), false);
  assertEquals(bloqueiosAgrupamentoNao([a, v], new Map([[a.sku, 'Vela X'], [v.sku, 'Vela Y']])).size, 0);
});
Deno.test('Agrupamento nulo mantém a família pelo nome operacional sem a cor', () => {
  assertEquals(identidadeFamilia(azul), identidadeFamilia(verde));
});
