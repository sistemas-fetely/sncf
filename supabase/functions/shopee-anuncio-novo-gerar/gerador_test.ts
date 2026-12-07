import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { strFromU8, strToU8, unzipSync, zipSync } from "npm:fflate@0.8.2";
import { escreverModeloShopee, lerModeloShopee } from "./modelo.ts";
import { montarShopee, precoShopee, type ProdutoShopee } from "./regras.ts";

const CHAVES = ["ps_category", "ps_product_name", "ps_product_description", "ps_sku_parent_short", "et_title_variation_integration_no", "et_title_variation_1", "et_title_option_for_variation_1", "et_title_image_per_variation", "et_title_variation_2", "et_title_option_for_variation_2", "ps_price", "ps_stock", "ps_sku_short", "ps_gtin_code", "ps_item_cover_image", ...Array.from({ length: 8 }, (_, i) => `ps_item_image_${i + 1}`), "ps_weight", "ps_length", "ps_width", "ps_height", "channel_id.90003", "ps_product_pre_order_dts", "ps_invoice_ncm", "et_title_reason"];
const col = (n: number) => { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const cel = (c: string, v: string, s = "") => `<c r="${c}"${s} t="inlineStr"><is><t>${v}</t></is></c>`;
function modeloShopee(): Uint8Array {
  const r1 = CHAVES.map((k, i) => cel(`${col(i + 1)}1`, k)).join("");
  const fixas = [2, 3, 4, 5, 6].map(n => `<row r="${n}">${cel(`A${n}`, n === 2 ? "basic" : `linha ${n}`)}${n === 2 ? cel("B2", "hashloja123") : ""}</row>`).join("");
  const antiga = `<row r="7">${cel("A7", "antigo", ' s="3"')}</row><row r="8">${cel("A8", "antigo")}</row>`;
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:AH8"/><sheetData><row r="1">${r1}</row>${fixas}${antiga}</sheetData></worksheet>`;
  return zipSync({
    "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="Instruções" sheetId="1" r:id="rId1"/><sheet name="Modelo" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1">${cel("A1", "leia")}</row></sheetData></worksheet>`),
    "xl/worksheets/sheet2.xml": strToU8(sheet),
  });
}
const foto = (url: string) => ({ tipo: "foto", vinculo: "variante", principal: true, ordem: 1, url_fonte: url, largura_px: 1000, ativo: true, canais: null });
const CAT = { categoria_id: 101267, categoria_path: "Casa e Decoração/Artigos de Festa/Louça Descartável" };
function prod(o: Partial<ProdutoShopee> & { sku: string; cod_cadastro: string }): ProdutoShopee {
  return { codigo_externo: o.cod_cadastro, grupo: "Prato", nome_operacional: "Prato Festa, Rosa, 20 cm (10un.)", nome_comercial: "Prato Festa", nome_comercial_ml: null, agrupamento_meli: null,
    colecao: "Festa", linha: "Célébrée", cor: "Rosa", cor_nome: "Rosa", estampa: null, descricao_produto: "Prato de papel para festa, 10 unidades.", descricao_tecnica: null,
    qtd_kit: 10, tamanho_numero: "20 cm", largura_cm: 20, altura_cm: 2, profundidade_cm: 20, peso_g: 150, medida_ref: null,
    midias: [foto(`https://img/${o.sku}.jpg`)], categoria: CAT, preco_classico: 21.39, preco_shopee: null, estoque: 7, ...o } as ProdutoShopee;
}
const rosa = prod({ sku: "PR.RS", cod_cadastro: "02001" });
const ouro = prod({ sku: "PR.GD", cod_cadastro: "02002", cor: "Dourado", cor_nome: "Metalic Gold", nome_operacional: "Prato Festa, Metalic Gold, 20 cm (10un.)" });

Deno.test('cor Shopee sobrepõe a cor longa real, sem abreviar a regra atual', () => {
  const texture = prod({ sku: 'PR.TX', cod_cadastro: '02003', cor_nome: 'Texture Metallic Gradient Color', nome_operacional: 'Prato Festa, Texture Metallic Gradient Color, 20 cm (10un.)' });
  const antes = montarShopee([rosa,texture]).find(l => l.sku === texture.sku)!;
  assertEquals(antes.opcao,'Texture Metallic Gradient Color');
  assert(antes.bloqueios.some(b => b.includes('31 caracteres') && b.includes("— preencha 'Nome Cor - Shopee' na planilha do catálogo")));
  const depois = montarShopee([rosa,{ ...texture,cor_shopee:'Texture Metallic Gradient' }]).find(l => l.sku === texture.sku)!;
  assertEquals(depois.opcao,'Texture Metallic Gradient');
  assertEquals(depois.bloqueios,[]);
  assertEquals(depois.valores.get('et_title_option_for_variation_1'),'Texture Metallic Gradient');
  for (const cor_shopee of [null,'','  ']) assertEquals(montarShopee([rosa,{ ...texture,cor_shopee }]).find(l => l.sku === texture.sku)!.opcao,antes.opcao);
});
Deno.test('duplicidade usa o valor final da cor Shopee e bloqueia toda a família', () => {
  const ls = montarShopee([rosa,{ ...ouro,cor_shopee:' rosa ' }]);
  for (const l of ls) assert(l.bloqueios.some(b => b.includes('duas variações com a cor')));
  assertEquals(montarShopee([{ ...rosa,cor_shopee:'Pink' },{ ...ouro,cor_shopee:'Gold' }]).map(l => l.bloqueios),[[],[]]);
});
Deno.test('limite 30 vale sobre a opção final; produto simples não ganha variação', () => {
  const ls = montarShopee([rosa,{ ...ouro,cor_shopee:'x'.repeat(31) }]);
  assert(ls.find(l => l.sku === ouro.sku)!.bloqueios.some(b => b.includes('31 caracteres') && b.includes('Nome Cor - Shopee')));
  assertEquals(montarShopee([rosa,{ ...ouro,cor_shopee:'x'.repeat(30) }]).map(l => l.bloqueios),[[],[]]);
  assertEquals(montarShopee([{ ...rosa,cor_shopee:'Pink' }])[0].opcao,null);
});

Deno.test("linha simples: sem campos de variação, título completo, Correios Ligado e fiscal vazio", () => {
  const [l] = montarShopee([rosa]);
  assertEquals(l.bloqueios, []);
  assertEquals(l.valores.get("ps_product_name"), "Prato Festa, Rosa, 20 cm (10un.)");
  assertEquals(l.valores.get("ps_category"), 101267);
  assertEquals(l.valores.get("ps_sku_parent_short"), "02001");
  assertEquals(l.valores.get("ps_sku_short"), "02001");
  assertEquals(l.valores.get("ps_price"), 21.39);
  assertEquals(l.valores.get("ps_weight"), 0.15);
  assertEquals(l.valores.get("channel_id.90003"), "Ligado");
  assert(!l.valores.has("et_title_variation_1"));
  assert(![...l.valores.keys()].some(k => k.startsWith("ps_invoice")));
});

Deno.test("família com 2 cores: mesmo pai e integração, Cor como variação, imagem por variação", () => {
  const ls = montarShopee([ouro, rosa]);
  assertEquals(ls.map(l => l.cod_cadastro), ["02001", "02002"]);
  for (const l of ls) {
    assertEquals(l.bloqueios, []);
    assertEquals(l.valores.get("ps_sku_parent_short"), "02001");
    assertEquals(l.valores.get("et_title_variation_integration_no"), "02001");
    assertEquals(l.valores.get("et_title_variation_1"), "Cor");
    assertEquals(l.valores.get("ps_product_name"), "Prato Festa, 20 cm (10un.)");
    assertEquals(l.valores.get("et_title_image_per_variation"), `https://img/${l.sku}.jpg`);
  }
  assertEquals(ls.map(l => l.opcao), ["Rosa", "Metalic Gold"]);
});

Deno.test("limites: título 120 e opção 30", () => {
  const longo = prod({ sku: "X", cod_cadastro: "03001", nome_operacional: "N".repeat(121) });
  assert(montarShopee([longo])[0].bloqueios.some(b => b.includes("máx. 120")));
  assertEquals(montarShopee([prod({ sku: "Y", cod_cadastro: "03002", nome_operacional: "N".repeat(120) })])[0].bloqueios, []);
  const cor = prod({ sku: "PR.ZZ", cod_cadastro: "02003", cor_nome: "C".repeat(31), nome_operacional: `Prato Festa, ${"C".repeat(31)}, 20 cm (10un.)` });
  assert(montarShopee([rosa, cor]).find(l => l.sku === "PR.ZZ")!.bloqueios.some(b => b.includes("máx. 30")));
});

Deno.test("bloqueios: sem foto, sem categoria, sem preço", () => {
  const [a] = montarShopee([prod({ sku: "A", cod_cadastro: "04001", midias: [] })]);
  assert(a.bloqueios.includes("sem foto da variante"));
  const [b] = montarShopee([prod({ sku: "B", cod_cadastro: "04002", categoria: null, grupo: "Chapéu" })]);
  assert(b.bloqueios.includes("grupo sem categoria Shopee (Chapéu)"));
  const [c] = montarShopee([prod({ sku: "C", cod_cadastro: "04003", preco_classico: null })]);
  assert(c.bloqueios.some(x => x.startsWith("sem preço")));
});

Deno.test("imagem por variação incompleta bloqueia a família inteira", () => {
  const ls = montarShopee([rosa, { ...ouro, midias: [] }]);
  for (const l of ls) assert(l.bloqueios.some(b => b.includes("imagem por variação incompleta")), l.sku);
});

Deno.test("preço: exceção da loja shopee vence o ML Clássico", () => {
  assertEquals(precoShopee({ preco_shopee: 19.9, preco_classico: 21.39 }), { preco: 19.9, origem: "shopee" });
  assertEquals(precoShopee({ preco_shopee: 0, preco_classico: 21.39 }), { preco: 21.39, origem: "ml_classico" });
  assertEquals(montarShopee([prod({ sku: "E", cod_cadastro: "05001", preco_shopee: 19.9 })])[0].valores.get("ps_price"), 19.9);
});

Deno.test("modelo: colunas pela chave da linha 1, linhas 1–6 e outras abas intactas, dados da linha 7", () => {
  const bytes = modeloShopee();
  const m = lerModeloShopee(bytes);
  assertEquals(m.aba, "Modelo");
  assertEquals(m.colunas.get("ps_price"), "K");
  const ls = montarShopee([rosa, ouro], new Set(m.colunas.keys()));
  const saida = escreverModeloShopee(bytes, m, ls.map(l => l.valores));
  const antes = strFromU8(unzipSync(bytes)["xl/worksheets/sheet2.xml"]), depois = strFromU8(unzipSync(saida)["xl/worksheets/sheet2.xml"]);
  const linha = (x: string, n: number) => new RegExp(`<row r="${n}">[\\s\\S]*?</row>`).exec(x)?.[0];
  for (let n = 1; n <= 6; n++) assertEquals(linha(depois, n), linha(antes, n));
  assert(!depois.includes("antigo"));
  assert(linha(depois, 7)!.includes('<c r="K7" s="3"><v>21.39</v></c>') || linha(depois, 7)!.includes('<c r="K7"><v>21.39</v></c>'));
  assert(linha(depois, 8)!.includes("Metalic Gold"));
  assertEquals(unzipSync(saida)["xl/worksheets/sheet1.xml"], unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
});

Deno.test("modelo sem ps_category é recusado", () => {
  const z = zipSync({ "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="X" r:id="rId1"/></sheets></workbook>`), "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/s.xml"/></Relationships>`), "xl/worksheets/s.xml": strToU8(`<worksheet><sheetData><row r="1">${cel("A1", "Título")}</row></sheetData></worksheet>`) });
  assertThrows(() => lerModeloShopee(z), Error, "ps_category");
});

Deno.test("modelo real: chaves com sufixo |x|y na aba Modelo vencem a aba de exemplo sem sufixo", () => {
  const sufixo = (k: string, i: number) => `${k}|${i % 2}|${i % 4}`;
  const r1 = CHAVES.map((k, i) => cel(`${col(i + 1)}1`, sufixo(k, i))).join("");
  const fixas = [2, 3, 4, 5, 6].map(n => `<row r="${n}">${cel(`A${n}`, `linha ${n}`)}</row>`).join("");
  const modelo = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${r1}</row>${fixas}</sheetData></worksheet>`;
  const ex1 = CHAVES.map((k, i) => cel(`${col(i + 1)}1`, k === "channel_id.90003" ? "channel_id_" : k)).join("");
  const exemplo = `<worksheet><sheetData><row r="1">${ex1}</row><row r="7">${cel("A7", "exemplo")}</row></sheetData></worksheet>`;
  const bytes = zipSync({
    "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="Fazer upload do exemplo" sheetId="1" r:id="rId1"/><sheet name="Modelo" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(exemplo),
    "xl/worksheets/sheet2.xml": strToU8(modelo),
  });
  const m = lerModeloShopee(bytes);
  assertEquals(m.aba, "Modelo");
  assertEquals(m.colunas.get("ps_price"), "K");
  assertEquals(m.colunas.get("channel_id.90003"), col(CHAVES.indexOf("channel_id.90003") + 1));
  const ls = montarShopee([rosa, ouro], new Set(m.colunas.keys()));
  assertEquals(ls.flatMap(l => l.avisos).filter(a => a.includes("não tem a coluna")), []);
  const saida = escreverModeloShopee(bytes, m, ls.map(l => l.valores));
  const depois = strFromU8(unzipSync(saida)["xl/worksheets/sheet2.xml"]);
  assert(/<row r="7"[\s\S]*?Ligado/.test(depois));
  assertEquals(unzipSync(saida)["xl/worksheets/sheet1.xml"], unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
  assertEquals(unzipSync(saida)["xl/workbook.xml"], unzipSync(bytes)["xl/workbook.xml"]);
});
