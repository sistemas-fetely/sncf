import { assertEquals, assertStringIncludes, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cfopBonificacao, recusaLancamento, itensLancamento, valorEsperadoBonificacao, dadosBonificacao, referenciaBonificacao } from "./gerar.ts";
import { payloadTrs } from "../_shared/nf-direta/gerar.ts";

const lanc = { id: "cff62679-2178-4b2c-8b2c-05ee913d26f0", tipo: "produto", status: "efetivado", nf_bonificacao_id: null, itens: [] };
const entrada = { naturezaId: 15110364401, lojaId: 206045757, contato: { id: 18347738728, numeroDocumento: "43.367.390/0004-98" }, itens: [{ sku: "A", codigo: "A", descricao: "Prato", produtoId: 1, quantidade: 2, valor: 19.08, origem: 0 }] };

Deno.test("CFOP 5910 na mesma UF e 6910 entre UFs", () => {
  assertEquals(cfopBonificacao("SC", "sc"), "5910");
  assertEquals(cfopBonificacao("SC", "SP"), "6910");
  assertThrows(() => cfopBonificacao("SC", null), Error, "UF");
});
Deno.test("só produto efetivado sem NF gera", () => {
  assertEquals(recusaLancamento(lanc), null);
  assertStringIncludes(recusaLancamento({ ...lanc, tipo: "dinheiro" }) ?? "", "produto efetivado");
  assertStringIncludes(recusaLancamento({ ...lanc, status: "lancado" }) ?? "", "produto efetivado");
  assertStringIncludes(recusaLancamento({ ...lanc, nf_bonificacao_id: "x" }) ?? "", "já tem NF");
});
Deno.test("itens com preço em 4 casas e total arredondado por linha", () => {
  const itens = itensLancamento([{ sku: "A", quantidade: 1, valor_unitario: 22.97504 }, { sku: "B", quantidade: 3, valor_unitario: 1.005 }]);
  assertEquals(itens.map(i => i.valor), [22.975, 1.005]);
  assertEquals(valorEsperadoBonificacao(itens), 22.98 + 3.02);
  assertThrows(() => itensLancamento([{ sku: "A", quantidade: 0, valor_unitario: 1 }]), Error, "quantidade");
  assertThrows(() => itensLancamento([]), Error, "sem itens");
});
Deno.test("NF 26669 real soma R$ 311,92", () => {
  const v = [9.52,19.08,19.08,19.08,19.08,19.08,19.08,19.08,11.43,9.52,13.34,13.34,13.34,13.34,15.26,15.26,15.26,8.76,9.52,7.61,11.43,11.43];
  assertEquals(valorEsperadoBonificacao(itensLancamento(v.map((valor_unitario, n) => ({ sku: `S${n}`, quantidade: 1, valor_unitario })))), 311.92);
});
Deno.test("payload vai ao parceiro, com referência e observação pedidas", () => {
  const d = dadosBonificacao(lanc, entrada, "26669", "Produto Bonificação para ações de MKT");
  const p = payloadTrs(d);
  assertEquals(p.contato, { id: 18347738728, numeroDocumento: "43367390000498" });
  assertEquals(p.numeroPedidoLoja, referenciaBonificacao(lanc.id));
  assertEquals(p.naturezaOperacao, { id: 15110364401 });
  assertEquals(p.parcelas, []);
  assertStringIncludes(p.observacoes, "Bonificação para ação de marketing · ref. NF 26669 (devolução 6918) · Acordo Produto Bonificação para ações de MKT");
  assertEquals(d.valorEsperado, 38.16);
});
