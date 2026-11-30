import { assertEquals } from "jsr:@std/assert@1";
import { deduplicarAnuncios } from "./lote.ts";

Deno.test("deduplica pela chave do upsert e mantém a última ocorrência", () => {
  const r = deduplicarAnuncios([
    { id: 101, titulo: "listagem antiga" },
    { id: 102, titulo: "outro anúncio" },
    { id: 101, titulo: "detalhe mais recente" },
  ]);

  assertEquals(r.itens, [
    { id: 101, titulo: "detalhe mais recente" },
    { id: 102, titulo: "outro anúncio" },
  ]);
  assertEquals(r.duplicadosDescartados, 1);
  assertEquals(r.amostraChavesDuplicadas, ["101"]);
});

Deno.test("conta toda repetição e limita somente a amostra das chaves", () => {
  const r = deduplicarAnuncios([
    { id: 1, v: "a" }, { id: 1, v: "b" }, { id: 1, v: "c" },
    { id: 2, v: "a" }, { id: 2, v: "b" },
    { id: 3, v: "a" }, { id: 3, v: "b" },
  ], 2);

  assertEquals(r.itens.map((i) => [i.id, i.v]), [[1, "c"], [2, "b"], [3, "b"]]);
  assertEquals(r.duplicadosDescartados, 4);
  assertEquals(r.amostraChavesDuplicadas, ["1", "2"]);
});

Deno.test("lote sem duplicidade permanece intacto", () => {
  const itens = [{ id: 10 }, { id: 20 }];
  assertEquals(deduplicarAnuncios(itens), {
    itens,
    duplicadosDescartados: 0,
    amostraChavesDuplicadas: [],
  });
});
