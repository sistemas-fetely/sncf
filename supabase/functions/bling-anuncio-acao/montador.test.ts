import { assertEquals } from "jsr:@std/assert@1";
import { montarCorpoPut } from "./montador.ts";
const get = {
  id: 1, status: 1, titulo: "Prato", descricao: "d", preco: { valor: 24.9, promocional: 0 }, produto: { id: 9 },
  imagens: [{ id: 5, url: "https://s3/x?Expires=1", tipo: 0, ordem: 1 }],
  atributos: [{ id: "a", nome: "Cor", tipo: 4, valor: "Laranja", unidade: "", id_externo: "COLOR" }],
  variacoes: [], anuncioLoja: { id: "MLB1" },
};
Deno.test("troca só o preço e preserva o resto", () => {
  const m = montarCorpoPut(get, { idLoja: 7, tipoIntegracao: "MercadoLivre" }, { preco: 19.9 });
  assertEquals(m.corpo.preco, { valor: 19.9, promocional: 0 });
  assertEquals([m.corpo.nome, m.corpo.descricao, m.corpo.produto, m.corpo.loja, m.corpo.integracao], ["Prato", "d", { id: 9 }, { id: 7 }, { tipo: "MercadoLivre" }]);
  assertEquals(m.corpo.atributos, [{ id: "a", valor: "Laranja" }]);
  assertEquals(m.corpo.imagens, [{ url: "https://s3/x?Expires=1", ordem: 1 }]);
});
Deno.test("lista o que o GET traz sem lugar no PUT e o que o PUT espera sem GET", () => {
  const m = montarCorpoPut(get, { idLoja: 7, tipoIntegracao: "MercadoLivre" }, { preco_promocional: 20 });
  assertEquals(m.semLugar, ["atributos[].id_externo", "atributos[].nome", "atributos[].tipo", "atributos[].unidade", "id", "imagens[].id", "imagens[].tipo", "status"]);
  assertEquals(m.putSemGet, ["estoques", "categoria", "mercadoLivre"]);
  assertEquals(m.avisos.length, 1);
});
