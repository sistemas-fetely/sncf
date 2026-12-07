import { assertEquals } from "jsr:@std/assert@1";
import {
  caminhoEtiquetaVenda,
  codigoHistorico,
  devolucaoSubstitutaElegivel,
  lerRastreiosNf,
  selecionarNfTransferencia,
} from "./etiqueta.ts";

Deno.test("NF substituta lê a NF e seu objeto, nunca o pedido de venda antigo", async () => {
  const caminhos: string[] = [];
  const rastreios = await lerRastreiosNf("27581335115", async (caminho) => {
    caminhos.push(caminho);
    if (caminho === "/nfe/27581335115") {
      return { data: { transporte: { volumes: [{ id: 16338449854 }] } } };
    }
    if (caminho === "/logisticas/objetos/16338449854") {
      return { data: { servico: { descricao: "PAC CONTRATO AG" }, rastreamento: { codigo: "AB123456789BR" } } };
    }
    throw new Error(`caminho inesperado: ${caminho}`);
  });
  assertEquals(caminhos, ["/nfe/27581335115", "/logisticas/objetos/16338449854"]);
  assertEquals(rastreios, [{ codigo: "AB123456789BR", servico: "PAC CONTRATO AG" }]);
  assertEquals(caminhos.some((c) => c.includes("idsVendas") || c.includes("pedidos/vendas")), false);
});

Deno.test("NF sem volume logístico não produz rastreio", async () => {
  const rastreios = await lerRastreiosNf("27581335115", async () => ({ data: { transporte: { volumes: [] } } }));
  assertEquals(rastreios, []);
});

Deno.test("pedido de venda preserva a consulta atual", () => {
  assertEquals(
    caminhoEtiquetaVenda("767"),
    "/logisticas/etiquetas?formato=PDF&idsVendas[]=767",
  );
});

Deno.test("reenvio e refaturamento são elegíveis; troca sem reenvio não é", () => {
  assertEquals(devolucaoSubstitutaElegivel({ finalidade: "devolucao", desfecho: "reenvio" }), true);
  assertEquals(devolucaoSubstitutaElegivel({ finalidade: "refaturar", desfecho: "nenhum" }), true);
  assertEquals(devolucaoSubstitutaElegivel({ finalidade: "devolucao", desfecho: "troca" }), false);
});

Deno.test("código histórico do SHP-1423 é bloqueado; código novo passa", () => {
  const historicos = new Set(["AP595844710BR"]);
  assertEquals(codigoHistorico("AP595844710BR", historicos), true);
  assertEquals(codigoHistorico("AB123456789BR", historicos), false);
});

Deno.test("TRS sem pedido de venda usa a NF viva; com venda ou NF morta fica fora", () => {
  const viva = { situacao: "autorizada", substituida_por_nf_id: null, anulada_por_devolucao_em: null };
  const r = selecionarNfTransferencia(
    ["trs66", "trs15", "trsSub", "trsSemBling"],
    new Set(["trs15"]),
    [
      { ...viva, id: "n1", pedido_venda_id: "trs66", bling_id: 27575203770 },
      { ...viva, id: "n2", pedido_venda_id: "trs15", bling_id: 1 },
      { ...viva, id: "n3", pedido_venda_id: "trsSub", bling_id: 2, substituida_por_nf_id: "n9" },
      { ...viva, id: "n4", pedido_venda_id: "trsSemBling", bling_id: null },
      { ...viva, id: "n5", pedido_venda_id: "outro", bling_id: 3 },
    ],
  );
  assertEquals([...r], [["trs66", "27575203770"]]);
});
