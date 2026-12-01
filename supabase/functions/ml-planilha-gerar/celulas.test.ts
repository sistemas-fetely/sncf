import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import * as XLSX from "npm:xlsx@0.18.5";
import { strFromU8, unzipSync } from "npm:fflate@0.8.2";
import { lerAnuncios, type Abas } from "../ml-planilha-ler/parser.ts";
import { conferirAlteracoes } from "../ml-planilha-ler/conferencia.ts";
import { aplicarAlteracoes, nomeArquivoGerado, valoresStatusDaPlanilha } from "./celulas.ts";
import { planilhaExemplo } from "./fixture.ts";

function ler(bytes: Uint8Array) {
  const wb = XLSX.read(bytes, { type: "array" });
  const abas: Abas = {};
  for (const n of wb.SheetNames) abas[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) as unknown[][];
  return { wb, linhas: lerAnuncios(abas) };
}

Deno.test("leitor grava a posição real de cada linha", () => {
  const { linhas } = ler(planilhaExemplo());
  assertEquals(linhas.map((l) => [l.mlb, l.aba_planilha, l.linha_planilha]), [["MLB111", "Anúncios", 7], ["MLB222", "Anúncios", 8]]);
});

Deno.test("xlsx sem coluna SKU lê e gera PRICE/STATUS normalmente", () => {
  const orig = planilhaExemplo(["SKU"]);
  assertEquals(ler(orig).linhas.map((l) => l.sku), [null, null]);
  const r = aplicarAlteracoes(orig, [{ mlb: "MLB111", campo: "PRICE", valor: 8.5, linha: 7 }, { mlb: "MLB222", campo: "STATUS", valor: "Inativo", linha: 8 }], valoresStatusDaPlanilha(orig));
  assertEquals(ler(r.bytes).linhas.map((l) => [l.sku, l.preco, l.estado]), [[null, 8.5, "Ativo"], [null, 24.9, "Inativo"]]);
  const antes = unzipSync(orig), depois = unzipSync(r.bytes);
  for (const k of Object.keys(antes)) if (k !== "xl/worksheets/sheet1.xml") assertEquals(depois[k], antes[k]);
});
Deno.test("gerador exige apenas ITEM_ID e os campos pedidos", () => {
  const preco = aplicarAlteracoes(planilhaExemplo(["STATUS", "SKU"]), [{ mlb: "MLB111", campo: "PRICE", valor: 8.5, linha: 7 }], new Set());
  assertEquals(preco.antes, { "MLB111|PRICE": "9.9" });
  const estado = aplicarAlteracoes(planilhaExemplo(["PRICE", "SKU"]), [{ mlb: "MLB111", campo: "STATUS", valor: "Inativo", linha: 7 }], new Set(["Ativo", "Inativo"]));
  assertEquals(estado.antes, { "MLB111|STATUS": "Ativo" });
});
Deno.test("gerador: chave obrigatória ausente informa as chaves presentes", () => {
  const erro = assertThrows(() => aplicarAlteracoes(planilhaExemplo(["PRICE"]), [{ mlb: "MLB111", campo: "PRICE", valor: 8, linha: 7 }], new Set()), Error, "falta a chave PRICE");
  assertEquals(erro.message.includes("Chaves presentes: ITEM_ID, SKU, TITLE, QUANTITY, STATUS, LISTING_TYPE, CATEGORY"), true);
  assertThrows(() => aplicarAlteracoes(planilhaExemplo(["ITEM_ID"]), [{ mlb: "MLB111", campo: "PRICE", valor: 8, linha: 7 }], new Set()), Error, "falta a chave ITEM_ID");
});

Deno.test("altera só 1 PRICE e 1 STATUS; resto, abas ocultas e validações preservados", () => {
  const orig = planilhaExemplo();
  const st = valoresStatusDaPlanilha(orig);
  assertEquals([...st], ["Ativo", "Inativo"]);
  const r = aplicarAlteracoes(orig, [{ mlb: "MLB111", campo: "PRICE", valor: 8.5, linha: 7 }, { mlb: "MLB222", campo: "STATUS", valor: "Inativo", linha: 8 }], st);
  assertEquals(r.antes, { "MLB111|PRICE": "9.9", "MLB222|STATUS": "Ativo" });
  const a = ler(orig).linhas, b = ler(r.bytes).linhas;
  const dif: string[] = [];
  a.forEach((la, i) => { for (const k of Object.keys(la) as (keyof typeof la)[]) if (JSON.stringify(la[k]) !== JSON.stringify(b[i][k])) dif.push(`${la.mlb}.${k}`); });
  assertEquals(dif.sort(), ["MLB111.preco", "MLB222.estado"]);
  assertEquals(b[0].preco, 8.5); assertEquals(b[1].estado, "Inativo");
  const { wb } = ler(r.bytes);
  assertEquals(wb.SheetNames, ["Anúncios", "Ajuda", "hidden", "dropdown_options_hidden"]);
  const zo = unzipSync(orig), zn = unzipSync(r.bytes);
  assertEquals(Object.keys(zn).sort(), Object.keys(zo).sort());
  for (const k of Object.keys(zo)) if (k !== "xl/worksheets/sheet1.xml") assertEquals(zn[k], zo[k], `entrada ${k} mudou`);
  const s1 = strFromU8(zn["xl/worksheets/sheet1.xml"]);
  assert(s1.includes('<dataValidation type="list" sqref="F7:F1000">'));
  assert(s1.includes('<col min="1" max="1" width="18" customWidth="1"/>'));
  assert(s1.includes('<c r="E7" s="2"><v>8.50</v></c>'), "preço com 2 casas e estilo preservado");
  assert(strFromU8(zn["xl/workbook.xml"]).includes('name="dropdown_options_hidden" sheetId="4" state="hidden"'));
});

Deno.test("MLB fora de posição → erro", () => {
  assertThrows(() => aplicarAlteracoes(planilhaExemplo(), [{ mlb: "MLB111", campo: "PRICE", valor: 8, linha: 8 }], new Set()), Error, "esperava o anúncio MLB111");
});

Deno.test("3 anúncios, 1 PRICE marcado: só cabeçalho 1–6 e linha 8 original; leitor retorna 1 anúncio", () => {
  const orig = planilhaExemplo([], true);
  const r = aplicarAlteracoes(orig, [{ mlb: "MLB222", campo: "PRICE", valor: 25.5, linha: 8 }], new Set());
  const antes = unzipSync(orig), depois = unzipSync(r.bytes);
  const xml = strFromU8(depois["xl/worksheets/sheet1.xml"]);
  const xmlOriginal = strFromU8(antes["xl/worksheets/sheet1.xml"]);
  assertEquals([...xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 8]);
  for (let n = 1; n <= 6; n++) {
    const re = new RegExp(`<row r="${n}">[\\s\\S]*?</row>`);
    assertEquals(xml.match(re)?.[0], xmlOriginal.match(re)?.[0]);
  }
  assert(xml.includes('<c r="Y8"><f>INDIRECT(&quot;Y8&quot;)</f></c>'));
  assert(xml.includes('<dimension ref="A1:Y8"/>'));
  assertEquals(xml.match(/<dataValidations[\s\S]*?<\/dataValidations>/)?.[0], xmlOriginal.match(/<dataValidations[\s\S]*?<\/dataValidations>/)?.[0]);
  assertEquals(xml.match(/<mergeCells[\s\S]*?<\/mergeCells>/)?.[0], xmlOriginal.match(/<mergeCells[\s\S]*?<\/mergeCells>/)?.[0]);
  assertEquals(Object.keys(depois).sort(), Object.keys(antes).sort());
  for (const k of Object.keys(antes)) if (k !== "xl/worksheets/sheet1.xml") assertEquals(depois[k], antes[k], `entrada ${k} mudou`);
  assertEquals(ler(r.bytes).linhas.map((l) => [l.mlb, l.preco, l.linha_planilha]), [["MLB222", 25.5, 8]]);
  assertEquals(r.linhas_mantidas, [8]);
});

Deno.test("duas células na mesma linha contam como uma linha no nome e na trilha", () => {
  const r = aplicarAlteracoes(planilhaExemplo([], true), [
    { mlb: "MLB333", campo: "PRICE", valor: 14, linha: 9 },
    { mlb: "MLB333", campo: "STATUS", valor: "Inativo", linha: 9 },
  ], new Set(["Ativo", "Inativo"]));
  assertEquals(r.linhas_mantidas, [9]);
  assertEquals(nomeArquivoGerado("Anuncios-2026_11_29-10_41.xlsx", r.linhas_mantidas.length), "Anuncios-2026_11_29-10_41_sncf_1linhas.xlsx");
  assertEquals(ler(r.bytes).linhas.map((l) => [l.mlb, l.preco, l.estado, l.linha_planilha]), [["MLB333", 14, "Inativo", 9]]);
  const registro = [{ mlb: "MLB333", campo: "PRICE" as const, valor: 14, status: "pedida", linhas_mantidas: r.linhas_mantidas }];
  assertEquals(conferirAlteracoes(registro, new Map())[0], { ...registro[0], valor_lido: null, status: "nao_confirmada" });
});

Deno.test("gerador recusa alteração nas linhas de ajuda e seleção vazia", () => {
  assertThrows(() => aplicarAlteracoes(planilhaExemplo(), [{ mlb: "MLB111", campo: "PRICE", valor: 8, linha: 6 }], new Set()), Error, "linha da planilha inválida");
  assertThrows(() => aplicarAlteracoes(planilhaExemplo(), [], new Set()), Error, "Nenhuma alteração pedida");
});
Deno.test("STATUS fora dos valores da planilha → erro", () => {
  assertThrows(() => aplicarAlteracoes(planilhaExemplo(), [{ mlb: "MLB111", campo: "STATUS", valor: "Pausado", linha: 7 }], new Set(["Ativo", "Inativo"])), Error, "não está entre os valores");
});

Deno.test("conferência na leitura seguinte", () => {
  const r = conferirAlteracoes([
    { mlb: "MLB111", campo: "PRICE", valor: 8.5, status: "pedida" },
    { mlb: "MLB222", campo: "STATUS", valor: "Inativo", status: "pedida" },
    { mlb: "MLB333", campo: "PRICE", valor: 5, status: "pedida" },
  ], new Map([["MLB111", { mlb: "MLB111", preco: 8.5, estado: "Ativo" }], ["MLB222", { mlb: "MLB222", preco: 24.9, estado: "Ativo" }]]));
  assertEquals(r.map((x) => x.status), ["confirmada", "nao_confirmada", "nao_confirmada"]);
});
Deno.test("texto com entidade hexadecimal (&#xa; do ML) volta como quebra de linha", async () => {
  const { zipSync, strToU8 } = await import("npm:fflate@0.8.2");
  const arqs = unzipSync(planilhaExemplo([], false, true));
  arqs["xl/sharedStrings.xml"] = strToU8(strFromU8(arqs["xl/sharedStrings.xml"]).replace("Descrição antiga", "Linha 1&#xa;&#xa;Linha 2"));
  const { anunciosDaPlanilha } = await import("./celulas.ts");
  assertEquals(anunciosDaPlanilha(zipSync(arqs), ["DESCRIPTION"])[0].valores.DESCRIPTION, "Linha 1\n\nLinha 2");
});
