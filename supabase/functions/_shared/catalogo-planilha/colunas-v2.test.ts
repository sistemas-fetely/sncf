import { assertEquals } from "jsr:@std/assert@1";
import { slugPorRotulo, slugCabecalhoCatalogo, mapearCabecalhosCatalogo, analisarCorShopee, analisarNomeMeli, analisarAgrupamentoMeli, analisarCelula, TIPO_TEXTO_LONGO, TIPO_TEXTO_INTEGRAL, colunasNaoComparadas, validarSlugs, somenteLeitura } from "./comparacao.ts";
import { camposDaLeitura } from './leitura-lotes.ts';

Deno.test('ordem nova: rótulos sem slug, contagens ignoradas e valores associados ao campo certo', () => {
  const rotulos = ['Código', 'Meta descrição', 'Descrição Tecnica', 'Descrição Comercial', 'Nome Comercial - Meli.', 'Caracteres - Nome Meli - até 60', 'Agrupamento Meli', 'Nome Cor - Shopee', 'Caracteres - Cor Shopee - até 30'];
  const slugs = mapearCabecalhosCatalogo(['cod_cadastro'], [[], rotulos]);
  const ficha = ['meta_descricao','descricao_tecnica','descricao_produto','nome_comercial_ml','agrupamento_meli','cor_shopee'].map(campo => ({ campo, importavel_planilha: true }));
  const nc = colunasNaoComparadas(slugs, rotulos.map(() => 'Produto'), true);
  const layout = validarSlugs(slugs, ficha, [], nc.ignorar);
  assertEquals(layout.colunas_ignoradas.filter(s => s.startsWith('_')).length, 2);
  assertEquals(nc.avisos.filter(a => /desconhecid|caracteres/i.test(a)), []);
  const campos = camposDaLeitura(slugs, nc.ignorar, ficha, somenteLeitura).map(f => f.campo);
  assertEquals(campos, ['descricao_tecnica','descricao_produto','nome_comercial_ml','agrupamento_meli','cor_shopee']);
  const dados = ['01234','meta','técnica','comercial','Meli',4,'Sim','Texture Metallic Gradient',25];
  const valores = Object.fromEntries(slugs.map((s,i) => [s,dados[i]]));
  assertEquals(valores.cor_shopee,'Texture Metallic Gradient');
  assertEquals(valores.descricao_tecnica,'técnica');
  assertEquals(valores.descricao_produto,'comercial');
  assertEquals(analisarCorShopee(null,valores.cor_shopee,null,5).tipo,'mudanca');
});
Deno.test('grafias Shopee e Shoope, limites entre parênteses e auxiliares normalizadas', () => {
  for (const r of ['Nome Cor - Shopee','Nome Cor - Shoope','Nome Cor - Shopee (até 30)','Nome Cor - Shoope (30 caracteres)']) assertEquals(slugPorRotulo(r),'cor_shopee');
  assertEquals(somenteLeitura(slugCabecalhoCatalogo(' CARACTERES – Cor Shópee - até 30 ')),true);
});
Deno.test('rótulo novo vence coluna antiga mesmo depois de inverter a ordem', () => {
  assertEquals(mapearCabecalhosCatalogo(['cod_cadastro','cor_shopee',''], [[],['Código','Antiga','Nome Cor - Shoope (até 30)']]),['cod_cadastro','_cor_shopee_anterior','cor_shopee']);
});
Deno.test('Nome Cor Shopee: limite 30, erro legível com valor integral', () => {
  assertEquals(analisarCorShopee(null,'x'.repeat(30),null,5).tipo,'mudanca');
  const c = analisarCorShopee(null,'x'.repeat(31),null,8);
  assertEquals(c.tipo,'erro');
  assertEquals(c.erro,'Linha 8: Nome Cor - Shopee com 31 caracteres (máx. 30)');
  assertEquals(c.valor_planilha,'x'.repeat(31));
});
Deno.test('cor Shopee vazia limpa para null e mantém comparação de três valores', () => {
  for (const v of [null,undefined,'','  ']) {
    assertEquals(analisarCorShopee('Rosa',v,'Rosa',5).tipo,'mudanca');
    assertEquals(analisarCorShopee('Rosa',v,'Rosa',5).valor_planilha,null);
    assertEquals(analisarCorShopee('Rosa',v,'Azul',5).tipo,'conflito');
    assertEquals(analisarCorShopee('Rosa',v,null,5).tipo,'ja_igual');
    assertEquals(analisarCorShopee(null,v,null,5).tipo,null);
  }
});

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
Deno.test("Descrição Comercial v2 entra na comparação de Produto e conserva o texto integral", () => {
  const campo = slugPorRotulo("Descrição Comercial");
  assertEquals(campo, "descricao_produto");
  const { ignorar } = colunasNaoComparadas([String(campo), "meta_descricao"], ["Produto", "Produto"], true);
  assertEquals(ignorar.has(String(campo)), false);
  assertEquals(ignorar.has("meta_descricao"), true);
  const texto = "  Celebre ♻️ → festa -> mesa\r\n\r\n*Luxo* — com  alegria\n ";
  const celula = analisarCelula("anterior", texto, "anterior", TIPO_TEXTO_INTEGRAL);
  assertEquals(celula.tipo, "mudanca");
  assertEquals(celula.valor_planilha, texto);
});
Deno.test("Descrição Comercial vazia é ignorada sem apagar a descrição do sistema", () => {
  for (const vazio of [null, undefined, "", " \r\n\t "]) {
    const celula = analisarCelula("Descrição atual\nSegunda linha", vazio, "Descrição atual\nSegunda linha", TIPO_TEXTO_INTEGRAL);
    assertEquals(celula.tipo, null);
    assertEquals(celula.valor_sistema, "Descrição atual\nSegunda linha");
  }
});
