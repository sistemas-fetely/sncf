import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { strFromU8, unzipSync } from "npm:fflate@0.8.2";
import { CAB_VELA, CAT_VELA, modeloVela } from "./fixture.ts";
import { escreverModelo, lerModelo, nomeArquivoAnuncioNovo } from "./modelo.ts";
import { casarColuna, corVariacao, fotosDoProduto, montarLinhas, type Atributo, type Produto } from "./regras.ts";
import { titulosDosProdutos } from './titulos.ts';
import { familiasPorTitulo, ordenarCores } from './familias.ts';
import { anuncioCasaProduto } from './codigos.ts';

const mapa: Atributo[] = JSON.parse(Deno.readTextFileSync(new URL("./mapa_vela.fixture.json", import.meta.url)));
const midias = JSON.parse(Deno.readTextFileSync(new URL("./midias_01001.fixture.json", import.meta.url)));
// 01001 como está no banco em 29/11/2026 (sncf_produtos + vw_ml_ficha_produto + vw_preco_canal + produto_midia).
const p01001: Produto = {
  cod_cadastro: "01001", sku: "VNRSL.FG.5.1", codigo_externo: "VNRSL.FG.5.1", grupo: "Vela", tipo: "Numérica", categoria_path: CAT_VELA,
  nome_operacional: "Vela Frost Glow Nº 1, cor Plain Pink, 5 cm (1un.)", nome_comercial: "Vela Frost Glow Nº 1, cor Plain Pink, 5 cm (1un.)", colecao: "Frost Glow", linha: "Lumier", cor: "Rosa", qtd_kit: 1, tamanho_numero: "5 cm",
  largura_cm: 4.2, altura_cm: 10.5, profundidade_cm: 1.4, peso_g: 15.4,
  valores: { "Cor": "Rosa", "SKU": "VNRSL.FG.5.1", "Set": "Não", "Base": "Não", "Forma": "Número", "Linha": "Lumier", "Marca": "FETELY", "Altura": "5", "Modelo": "Frost Glow", "Estoque": "1", "Material": "Cera", "Condição": "Novo", "Quantidade": "1", "Custo de envio": "Por conta do comprador", "Forma de envio": "Mercado Envios", "Tipo de produto": "Vela", "Formato de venda": "Unidade", "Tipo de garantia": "Garantia do vendedor", "Tempo de garantia": "30", "Unidade de Altura": "cm", "Retirar pessoalmente": "Não aceito", "Quantidade de unidades": "1", "Código universal de produto": "0631911275043", "Unidade de Tempo de garantia": "dias", "Varia por: Nome comercial da cor": "Plain Pink" },
  canais: { ml_classico: 10.59, ml_premium: 11.09 }, preco_manual: null, midias, medida_ref: null,
};
const tipos = [{ slug: "ml_classico", texto: "Clássico" }, { slug: "ml_premium", texto: "Premium" }];

Deno.test("modelo: linha 1 = categoria, linha 3 = cabeçalho (1ª linha), linha 4 = obrigatório", () => {
  const [aba] = lerModelo(modeloVela());
  assertEquals(aba.nome, "Velas"); assertEquals(aba.categoria, CAT_VELA);
  assertEquals(aba.colunas.find((c) => c.col === "C")?.cabecalho, "Código universal de produto");
  assert(aba.colunas.find((c) => c.cabecalho === "Título")!.obrigatoria);
});

for (const codigo of ['VNRSL.FG.5.1', '01001']) {
  Deno.test(`SKU ML: ${codigo === p01001.sku ? 'legado codigo_externo = sku' : 'novo codigo_externo = cod_cadastro'}`, () => {
    const p = { ...p01001, codigo_externo: codigo };
    const [aba] = lerModelo(modeloVela());
    const coluna = aba.colunas.find(c => c.cabecalho === 'SKU');
    if (!coluna) throw new Error('Coluna SKU ausente');
    const linhas = montarLinhas(p, aba, mapa, tipos);
    assertEquals(linhas.map(l => l.valores.get(coluna.col)), [codigo, codigo]);
    const xml = strFromU8(unzipSync(escreverModelo(modeloVela(), new Map([[aba.nome, linhas.map(l => l.valores)]]), [aba.nome]))[aba.path]);
    assert(xml.includes(`<t xml:space="preserve">${codigo}</t>`));
    assertEquals(anuncioCasaProduto(codigo, p), true);
    assertEquals(anuncioCasaProduto(p.sku, p), true);
    assertEquals(anuncioCasaProduto('OUTRO', p), false);
  });
}
Deno.test('SKU ML vazio é recusado sem fallback para SKU/cadastro', () => {
  const [aba] = lerModelo(modeloVela());
  assertThrows(() => montarLinhas({ ...p01001, codigo_externo: ' ' }, aba, mapa, tipos), Error, 'sem codigo_externo');
});

Deno.test("casar coluna: igualdade vence 'começa com'; categoria vence '*'", () => {
  assertEquals(casarColuna("Altura (cm)", CAT_VELA, mapa)?.valor, "embalagem");
  assertEquals(casarColuna("Altura", CAT_VELA, mapa)?.valor, "tamanho_num");
  assertEquals(casarColuna("Código universal de produto (EAN)", CAT_VELA, mapa)?.valor, "ean");
});

Deno.test("01001 mantém os atributos aprovados e usa preço do site e foto da variante", () => {
  const [aba] = lerModelo(modeloVela());
  const ls = montarLinhas(p01001, aba, mapa, tipos);
  assertEquals(ls.length, 2);
  const v = (cab: string, l = ls[0]) => l.valores.get(aba.colunas.find((c) => c.cabecalho === cab)!.col);
  assertEquals(ls[0].bloqueios, []);
  assertEquals(v("Título"), "Vela Frost Glow Nº 1, cor Plain Pink, 5 cm (1un.)");
  assertEquals(v("Código universal de produto"), "0631911275043");
  assertEquals(v("SKU"), "VNRSL.FG.5.1");
  assertEquals(v("Formato de venda"), "Unidade"); assertEquals(v("Material"), "Cera"); assertEquals(v("Forma"), "Número");
  assertEquals(v("Altura"), 5); assertEquals(v("Unidade de Altura"), "cm");
  assertEquals(v("Marca"), "FETELY"); assertEquals(v("Modelo"), "Frost Glow");
  assertEquals(v("Tempo de garantia"), 30); assertEquals(v("Unidade de Tempo de garantia"), "dias");
  assertEquals(v("Forma de envio"), "Mercado Envios"); assertEquals(v("Retirar pessoalmente"), "Não aceito");
  assertEquals(v("Tipo de anúncio"), "Clássico"); assertEquals(v("Tipo de anúncio", ls[1]), "Premium");
  assertEquals(v("Preço [R$]"), 10.59); assertEquals(v("Preço [R$]", ls[1]), 11.09);
  assertEquals([v("Largura (cm)"), v("Altura (cm)"), v("Profundidade (cm)"), v("Peso físico (kg)")], [5, 11, 2, 0.016]);
  assertEquals(v("NCM"), undefined); // fiscal fica vazio e não bloqueia
  // Somente a capa da variante entra; as sete fotos do produto pai não complementam o anúncio.
  const fotos = String(v("Fotos")).split(",");
  assert(fotos[0].includes("frost_glow_-_pink"));
  assertEquals(fotos.length, 1);
  assertEquals(fotos, fotosDoProduto(midias));
});

Deno.test("fotos: produto pai nunca entra; variante respeita capa, canal, largura e limite", () => {
  const apenasPai = midias.filter((m: { vinculo: string }) => m.vinculo === "produto");
  assertEquals(fotosDoProduto(apenasPai), []);
  const variantes = Array.from({ length: 12 }, (_, i) => ({
    tipo: "foto", vinculo: "variante", principal: i === 11, ordem: i,
    url_fonte: `https://img.teste/v${i}.jpg`, largura_px: 1200, ativo: true, canais: ["ml"],
  }));
  const fotos = fotosDoProduto([
    ...apenasPai,
    ...variantes,
    { ...variantes[0], url_fonte: "https://img.teste/pequena.jpg", largura_px: 499 },
    { ...variantes[0], url_fonte: "https://img.teste/outro-canal.jpg", canais: ["bling"] },
  ]);
  assertEquals(fotos.length, 10);
  assertEquals(fotos[0], "https://img.teste/v11.jpg");
  assert(!fotos.some((u) => u.includes("pequena") || u.includes("outro-canal") || u.includes("cdn.shopify.com")));
});

Deno.test("bloqueios: título > 60, sem foto, sem preço e obrigatória sem mapa", () => {
  const [aba] = lerModelo(modeloVela(undefined, new Set(["Título", "Personagem"])));
  const [l] = montarLinhas({ ...p01001, midias: [], canais: {} }, aba, mapa, tipos.slice(0, 1), { titulo: "x".repeat(61) });
  assert(l.bloqueios.includes("nome com 61 caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo"));
  assert(l.bloqueios.includes("sem foto da variante")); assert(l.bloqueios.includes("sem preço Clássico"));
  assert(l.bloqueios.includes(`falta Personagem na categoria ${CAT_VELA}`));
});

Deno.test("Preço ML manual vence o canal; sem dimensão usa a referência do grupo", () => {
  const [aba] = lerModelo(modeloVela());
  const [l] = montarLinhas({ ...p01001, preco_manual: 9.9, largura_cm: null, medida_ref: { largura_cm: 8, altura_cm: 8.2, comprimento_cm: 20, peso_kg: 0.07 } }, aba, mapa, tipos.slice(0, 1));
  assertEquals(l.preco, 9.9);
  assertEquals(l.valores.get(aba.colunas.find((c) => c.cabecalho === "Altura (cm)")!.col), 9);
});

Deno.test("escrita: linhas 1–8 intactas, dados a partir da 9 com estilo da linha 9, resto do zip igual", () => {
  const orig = modeloVela();
  const [aba] = lerModelo(orig);
  const ls = montarLinhas(p01001, aba, mapa, tipos);
  const out = escreverModelo(orig, new Map([["Velas", ls.map((l) => l.valores)]]), ["Velas"]);
  const a = unzipSync(orig), b = unzipSync(out);
  for (const k of Object.keys(a)) if (k !== "xl/worksheets/sheet2.xml") assertEquals(b[k], a[k], k);
  const xo = strFromU8(a["xl/worksheets/sheet2.xml"]), xn = strFromU8(b["xl/worksheets/sheet2.xml"]);
  for (let n = 1; n <= 8; n++) assertEquals(new RegExp(`<row r="${n}"[\\s\\S]*?</row>`).exec(xn)?.[0], new RegExp(`<row r="${n}"[\\s\\S]*?</row>`).exec(xo)?.[0]);
  assert(xn.includes('<c r="F9" s="2" t="inlineStr"><is><t xml:space="preserve">VNRSL.FG.5.1</t></is></c>'));
  assert(xn.includes('<row r="10">')); assert(!xn.includes('<row r="11">'));
  assert(xn.includes("<mergeCell ref=\"A1:F1\"/>") && xn.includes("sqref=\"K9:K5000\""));
  assertEquals(nomeArquivoAnuncioNovo("modelo.xlsx", 2), "modelo_sncf_2anuncios.xlsx");
});

Deno.test('01010 + 01020: família Nº 0, título idêntico e quatro linhas consecutivas; contador ML vazio', () => {
  const orig = modeloVela([...CAB_VELA, 'Quantidade de caracteres']);
  const [aba] = lerModelo(orig);
  const azul: Produto = { ...p01001, cod_cadastro: '01010', sku: 'VNRSL.FG.5.0.A', cor: 'Azul', cor_nome: 'Plain Blue', nome_operacional: 'Vela Frost Glow Nº 0, cor Plain Blue, 5 cm (1un.)', valores: { ...p01001.valores, SKU: 'VNRSL.FG.5.0.A', 'Varia por: Nome comercial da cor': 'Azul' } };
  const verde: Produto = { ...azul, cod_cadastro: '01020', sku: 'VNRSL.FG.5.0.V', cor: 'Verde', cor_nome: 'Plain Green', nome_operacional: 'Vela Frost Glow Nº 0, cor Plain Green, 5 cm (1un.)', valores: { ...azul.valores, SKU: 'VNRSL.FG.5.0.V', 'Varia por: Nome comercial da cor': 'Verde' } };
  const titulos = titulosDosProdutos([azul, verde], true);
  const selecionadas = [verde, azul].map(p => ({ ...p, aba: aba.nome, titulo: titulos.get(p.sku)?.titulo ?? '', cor_variacao: corVariacao(p, mapa), precos: p.canais }));
  const familias = familiasPorTitulo(selecionadas);
  assertEquals(familias.length, 1);
  assertEquals(familias[0].bloqueios, []);
  assertEquals(familias[0].titulo, 'Vela Frost Glow Nº 0, 5 cm (1un.)');
  const linhas = ordenarCores(selecionadas).flatMap(p => montarLinhas(p, aba, mapa, tipos, { titulo: p.titulo }));
  assertEquals(linhas.length, 4);
  const coluna = (nome: string) => { const c = aba.colunas.find(c => c.cabecalho === nome); if (!c) throw new Error(nome); return c.col; };
  assertEquals(linhas.map(l => l.valores.get(coluna('Título'))), Array(4).fill(familias[0].titulo));
  assertEquals(linhas.map(l => l.valores.get(coluna('Varia por: Nome comercial da cor'))), ['Azul', 'Azul', 'Verde', 'Verde']);
  assertEquals(linhas.map(l => l.tipo.texto), ['Clássico', 'Premium', 'Clássico', 'Premium']);
  assertEquals(linhas.map(l => l.valores.get(coluna('Quantidade'))), ['1', '1', '1', '1']);
  assertEquals(linhas.map(l => l.valores.get(coluna('Quantidade de caracteres'))), Array(4).fill(undefined));
  const out = escreverModelo(orig, new Map([[aba.nome, linhas.map(l => l.valores)]]), [aba.nome]);
  const xml = strFromU8(unzipSync(out)[aba.path]);
  for (const n of [9, 10, 11, 12]) { assert(xml.includes(`<row r="${n}">`)); assert(!xml.includes(`r="${coluna('Quantidade de caracteres')}${n}"`)); }
  assert(!xml.includes('<row r="13">'));
});

Deno.test('casamento: exato e primeira linha; prefixo ambíguo ou outro campo sem mapa nunca escreve', () => {
  assertEquals(casarColuna(' Quantidade\ncontador', CAT_VELA, mapa)?.coluna, 'Quantidade');
  assertEquals(casarColuna('Quantidade de caracteres', CAT_VELA, mapa), null);
  assertEquals(casarColuna('Quantidade (un.)', CAT_VELA, mapa, ['Quantidade (un.)', 'Quantidade de caracteres']), null);
  assertEquals(casarColuna('Quantidade (un.)', CAT_VELA, mapa), mapa.find(a => a.coluna === 'Quantidade'));
});

Deno.test("descrição: catálogo limpo para o ML vence o texto padrão; edição também é limpa", () => {
  const [aba] = lerModelo(modeloVela());
  const col = aba.colunas.find((c) => c.cabecalho === "Descrição")!.col;
  const cat = montarLinhas({ ...p01001, descricao_produto: "♻️ Vela reciclável\n*Cor* → Plain Pink — 5 cm" }, aba, mapa, tipos)[0];
  assertEquals(cat.valores.get(col), "Vela reciclável\n*Cor*: Plain Pink — 5 cm");
  const padrao = montarLinhas({ ...p01001, descricao_produto: null }, aba, mapa, tipos)[0];
  assert(String(padrao.valores.get(col)).startsWith("Vela Frost Glow Nº 1"));
  const editada = montarLinhas(p01001, aba, mapa, tipos, { descricao: "Festa 🎉 → já" })[0];
  assertEquals(editada.valores.get(col), "Festa: já");
});
