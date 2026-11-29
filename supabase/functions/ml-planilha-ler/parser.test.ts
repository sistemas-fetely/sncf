import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { detectarTipo, lerAnuncios, lerFichas } from "./parser.ts";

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
  assertThrows(() => lerAnuncios(a), Error, "PRICE");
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
  const f: any = ficha(); f["Outra"] = [["ID", "TITLE", "DOMAIN_ID"], [], [], [], ["MLB1", "x", "d"]];
  assertThrows(() => lerFichas(f), Error, "Outra");
});
Deno.test("planilha sem abas conhecidas falha", () => { assertThrows(() => detectarTipo({ Planilha1: [["A"]] }), Error, "não reconhecida"); });
