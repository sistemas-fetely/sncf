import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { ITENS, TOTAL_PRODUTOS, payloadDevolucaoCompra, resolverItens, divergenciasLidas } from "./gerar.ts";

Deno.test("18 SKUs e total de produtos de R$ 81.610,20", () => {
  assertEquals(ITENS.length, 18);
  assertEquals(ITENS[0].sku, "CL-MC-BLR-15-PRT/02124");
  assertEquals(ITENS[17].sku, "CL-MC-BLR-25-CLR/02141");
  assertEquals(TOTAL_PRODUTOS, 81610.2);
});
Deno.test("sem codigo_externo recusa antes do Bling", () => {
  assertThrows(() => resolverItens([], new Map()), Error, "codigo_externo");
});
Deno.test("payload: saída, finalidade 4, chave referenciada, transporte v3, origem 1", () => {
  const prod = ITENS.map(i => ({ sku: i.sku, codigo_externo: i.sku.split("/")[1], ncm: "4823.90.99" }));
  const itens = resolverItens(prod, new Map(ITENS.map((i, n) => [i.sku, { id: 100 + n, descricao: "x" }])));
  const p = payloadDevolucaoCompra({ naturezaId: 1, lojaId: 2, itens });
  assertEquals([p.tipo, p.finalidade, p.documentoReferenciado.chaveAcesso.length], [1, 4, 44]);
  assertEquals(p.itens[0].codigo, "02124");
  assertEquals(p.itens.every(i => i.origem === 1 && i.quantidade === 510), true);
  assertEquals(p.transporte.transportador?.numeroDocumento, "07906565000181");
  assertEquals(divergenciasLidas({}, 1).length > 0, true);
});
