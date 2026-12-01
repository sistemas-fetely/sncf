import { assertEquals } from "jsr:@std/assert@1";
import { slugPorRotulo, slugCabecalhoCatalogo, analisarNomeMeli, analisarAgrupamentoMeli, analisarCelula, TIPO_TEXTO_LONGO } from "./comparacao.ts";

Deno.test("cabeçalhos literais da v2 (como o time criou) viram os campos certos", () => {
  assertEquals(slugPorRotulo("Nome Comercial - Meli."), "nome_comercial_ml");
  assertEquals(slugPorRotulo("Agrupamento Meli"), "agrupamento_meli");
  assertEquals(slugPorRotulo("Descrição Tecnica "), "descricao_tecnica");
  assertEquals(slugPorRotulo("Descrição Técnica"), "descricao_tecnica");
  assertEquals(slugPorRotulo("Descrição Comercial"), "descricao_produto");
  assertEquals(slugPorRotulo("Descrição"), null);
  assertEquals(slugCabecalhoCatalogo("Nome Comercial - Meli."), "nome_comercial_ml");
});
Deno.test("Nome Meli acima de 60 é erro da linha, sem truncar", () => {
  const c = analisarNomeMeli(null, "x".repeat(61), null, 7);
  assertEquals(c.tipo, "erro");
  assertEquals(c.erro, "Linha 7: Nome comercial Meli tem 61 caracteres (máximo 60); o valor não foi truncado.");
  assertEquals(analisarNomeMeli(null, "x".repeat(60), null, 7).tipo, "mudanca");
});
Deno.test("Agrupamento Meli aceita só Sim/Não, qualquer caixa, com ou sem acento", () => {
  assertEquals(analisarAgrupamentoMeli(null, "SIM", null, 5).valor_planilha, "true");
  assertEquals(analisarAgrupamentoMeli(null, "não", null, 5).valor_planilha, "false");
  assertEquals(analisarAgrupamentoMeli(null, "NAO", null, 5).valor_planilha, "false");
  const e = analisarAgrupamentoMeli(null, "1", null, 5);
  assertEquals([e.tipo, e.erro], ["erro", 'Linha 5: Agrupamento Meli aceita só Sim ou Não (veio "1").']);
});
Deno.test("Descrição técnica preserva quebras de linha", () => {
  assertEquals(analisarCelula(null, " Altura: 5 cm\r\n\r\nPeso:  10 g ", null, TIPO_TEXTO_LONGO).valor_planilha, "Altura: 5 cm\n\nPeso:  10 g");
});
Deno.test("célula vazia é ignorada: não gera mudança nem apaga o valor do sistema", () => {
  assertEquals(analisarCelula("antigo", "  ", "antigo", TIPO_TEXTO_LONGO).tipo, null);
  assertEquals(analisarAgrupamentoMeli(true, null, true, 5).tipo, null);
});
