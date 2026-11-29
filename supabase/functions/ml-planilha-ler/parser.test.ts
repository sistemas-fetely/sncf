import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { detectarTipo, lerAnuncios, lerFichas, colunasAusentes, resolverSkuAusente } from "./parser.ts";

const CAB = ["FAMILY_ID", "ITEM_ID", "SKU", "TITLE", "QUANTITY", "PRICE", "SALE_PRICE", "TIERED_PRICING_QUANTITY_1", "TIERED_PRICING_PRICE_1", "TIERED_PRICING_QUANTITY_2", "TIERED_PRICING_PRICE_2", "STATUS", "LISTING_TYPE", "CATEGORY", "SHIPPING_HEIGHT", "SHIPPING_WEIGHT"];
const ajuda = [[], [], [], [], []];
const anuncios = () => ({ "Anúncios": [CAB, ...ajuda, ["-", "MLB1", "VELA.1", "Vela 1", "10", "29,90", "-", "5", "25,42", "-", "-", "Ativo", "Clássico", "Velas", "10", "0,2"]], Ajuda: [] });

Deno.test("anúncios: chaves, '-' vazio e atacado", () => {
  const [l] = lerAnuncios(anuncios());
  assertEquals(detectarTipo(anuncios()), "anuncios");
  assertEquals([l.mlb, l.family_id, l.preco, l.preco_promocional, l.estoque, l.envio_peso_kg], ["MLB1", null, 29.9, null, 10, 0.2]);
  assertEquals(l.atacado, [{ qtd: 5, preco: 25.42 }]);
});
Deno.test("anúncios: chave faltando falha com o nome", () => {
  const a = anuncios(); a["Anúncios"][0] = CAB.filter((c) => c !== "PRICE");
  const erro = assertThrows(() => lerAnuncios(a), Error, "PRICE");
  assertEquals(erro.message.includes(`Chaves presentes: ${a["Anúncios"][0].join(", ")}`), true);
});
const ficha = () => ({
  Ajuda: [["x"]], hidden: [["y"]],
  "Velas de aniversário": [
    ["ID", "SKU", "DOMAIN_ID", "CATEGORY_ID", "TITLE", "BRAND", "HEIGHT", "HEIGHT_UNIT"],
    ["FIXED", "FIXED", "FIXED", "FIXED", "FIXED", "ATTRIBUTE", "ATTRIBUTE", "ATTRIBUTE_UNIT"],
    [], ["MLB", "SKU", "Domínio", "Categoria", "Título", "Marca", "Altura", ""],
    ["MLB9", "VELA.9", "MLB-CANDLES", "MLB1", "Vela 9", "Fetely", "8", "cm"],
    ["MLB8", "-", "MLB-CANDLES", "MLB1", "Vela 8", "-", "-", "-"],
  ],
});
Deno.test("fichas: ignora Ajuda/hidden, atributo com unidade e rótulo", () => {
  assertEquals(detectarTipo(ficha()), "fichas");
  const ls = lerFichas(ficha());
  assertEquals(ls.length, 2);
  assertEquals(ls[0].atributos.HEIGHT, { valor: "8", unidade: "cm", rotulo: "Altura", tipo: "ATTRIBUTE" });
  assertEquals(ls[1].sku, null); assertEquals(ls[1].atributos, {});
});
Deno.test("fichas: aba de categoria desconhecida sem chaves falha com o nome", () => {
  const f: any = ficha(); f["Outra"] = [["ID", "TITLE"], [], [], [], ["MLB1", "x"]];
  assertThrows(() => lerFichas(f), Error, "Outra");
});
Deno.test("planilha sem abas conhecidas falha", () => { assertThrows(() => detectarTipo({ Planilha1: [["A"]] }), Error, "não reconhecida"); });

Deno.test("anúncios: só ITEM_ID/PRICE/STATUS obrigatórios; SKU ausente vira aviso e resolve pelo MLB", () => {
  const abas = { "Anúncios": [["ITEM_ID", "PRICE", "STATUS"], ...ajuda, ["MLB1", 29.9, "Ativo"], ["MLB2", 12, "Inativo"]] };
  const linhas = lerAnuncios(abas);
  assertEquals(linhas.map((l) => [l.mlb, l.sku, l.preco, l.estado]), [["MLB1", null, 29.9, "Ativo"], ["MLB2", null, 12, "Inativo"]]);
  const ausentes = colunasAusentes(abas, "anuncios");
  assertEquals(ausentes["Anúncios"].includes("SKU"), true);
  assertEquals(resolverSkuAusente(linhas, ausentes, new Map([["MLB1", "VELA.1"]])).map((l) => l.sku), ["VELA.1", null]);
});
Deno.test("SKU presente na planilha não é substituído pelo espelho", () => {
  const abas = anuncios();
  assertEquals(resolverSkuAusente(lerAnuncios(abas), colunasAusentes(abas, "anuncios"), new Map([["MLB1", "OUTRO"]]))[0].sku, "VELA.1");
});
Deno.test("fichas: só ID/DOMAIN_ID obrigatórios", () => {
  const abas = { Categoria: [["ID", "DOMAIN_ID"], [], [], [], ["MLB9", "MLB-CANDLES"]] };
  const [l] = lerFichas(abas);
  assertEquals([l.mlb, l.domain_id, l.sku, l.category_id, l.titulo], ["MLB9", "MLB-CANDLES", null, null, null]);
  assertEquals(colunasAusentes(abas, "fichas").Categoria.includes("SKU"), true);
});
