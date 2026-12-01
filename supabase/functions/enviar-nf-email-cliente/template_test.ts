import { assertEquals, assertStringIncludes, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cobrancaAcerto, montarEmailNf, type DadosEmail } from "./template.ts";

const dados: DadosEmail = {
  contexto: "acerto_consignado", assunto: "NF do acerto ACE-202611-002", numeroNf: "920",
  pedidoRef: "ACE-202611-002", cliente: "Utilplast Ltda", emitenteCnpj: "63.591.078/0001-48",
  acerto: { numero: "ACE-202611-002", competencia: "2026-11-01", periodo_inicio: "2026-11-01", periodo_fim: "2026-11-30", valor_total: 1378.33 },
  titulo: { valor_bruto: 1378.33, data_vencimento_atual: "2026-12-10", tipo_pagamento: "pix", link_pagamento: "00020126580014BR.GOV.BCB.PIX", pix_txid: "ACE002", linha_digitavel: null },
  conta: { nome_exibicao: "Itaú Fetely", banco: "Itaú", numero_conta: "12345-6", agencia: "1234", chave_pix: "pix.itau@fetelycorp.com.br", chave_pix_tipo: "email" },
};
Deno.test("PIX usa exclusivamente a chave da conta, nunca CNPJ emitente ou txid", () => {
  const pagamento = cobrancaAcerto(dados);
  assertEquals(pagamento.linkPix, null);
  assertEquals(pagamento.copiaCola, "00020126580014BR.GOV.BCB.PIX");
  assertEquals(pagamento.chave, "pix.itau@fetelycorp.com.br");
  assertEquals(pagamento.chaveTipo, "email");
  assertEquals(pagamento.conta?.numero_conta, "12345-6");
  assertEquals(pagamento.valor, 1378.33);
  assertEquals(pagamento.vencimento, "2026-12-10");
  const corpo = montarEmailNf(dados);
  assertStringIncludes(corpo.text, pagamento.copiaCola ?? "payload ausente");
  assertStringIncludes(corpo.html, pagamento.chave ?? "chave ausente");
});
Deno.test("PIX link preserva URL do título e informa a chave da conta sem copia e cola", () => {
  const comLink = { ...dados, titulo: { ...dados.titulo, valor_bruto: 1378.33, data_vencimento_atual: "2026-12-10", tipo_pagamento: "pix", link_pagamento: "https://pagamento.exemplo.test/pix/002", pix_txid: "ACE002", linha_digitavel: null } };
  const pagamento = cobrancaAcerto(comLink);
  assertEquals(pagamento.linkPix, "https://pagamento.exemplo.test/pix/002");
  assertEquals(pagamento.copiaCola, null);
  assertEquals(pagamento.chave, "pix.itau@fetelycorp.com.br");
  assertEquals(pagamento.conta, dados.conta);
  assertStringIncludes(montarEmailNf(comLink).html, 'href="https://pagamento.exemplo.test/pix/002"');
});
Deno.test("PIX sem chave na conta impede envio mesmo com CNPJ disponível", () => {
  assertThrows(() => montarEmailNf({ ...dados, conta: null }), Error, "conta de recebimento sem chave PIX");
  assertThrows(() => montarEmailNf({ ...dados, conta: { ...dados.conta, nome_exibicao: null, banco: null, numero_conta: null, agencia: null, chave_pix: " ", chave_pix_tipo: "email" } }), Error, "conta de recebimento sem chave PIX");
});
Deno.test("período ausente é omitido e período preenchido é preservado", () => {
  assertStringIncludes(montarEmailNf(dados).text, "período 01/11–30/11");
  const acerto = { numero: "ACE-202611-002", competencia: "2026-11-01", periodo_inicio: null, periodo_fim: null, valor_total: 1378.33 };
  assertEquals(montarEmailNf({ ...dados, acerto }).text.includes("período"), false);
});
Deno.test("retificação usa data do envio anterior quando disponível", () => {
  const retificacao = { ...dados, assunto: "RETIFICAÇÃO — NF 001184", envioAnterior: "2026-11-30T23:00:00Z" };
  assertStringIncludes(montarEmailNf(retificacao).text, "Este e-mail substitui o enviado em 30/11/2026. Desconsidere o código PIX anterior e use somente o abaixo.");
  assertStringIncludes(montarEmailNf({ ...retificacao, envioAnterior: null }).text, "Este e-mail substitui o enviado. Desconsidere");
  assertEquals(montarEmailNf(dados).text.includes("Desconsidere"), false);
});
Deno.test("venda direta ignora dados de acerto e assunto da fila", () => {
  const direta = { ...dados, contexto: "venda_direta" };
  const semAcerto = { ...direta, assunto: null, acerto: undefined, titulo: null, conta: null, emitenteCnpj: null };
  assertEquals(montarEmailNf(direta), montarEmailNf(semAcerto));
  assertEquals(montarEmailNf(direta).template, "nf-cliente-balcao");
});
Deno.test("boleto usa a linha digitável do título", () => {
  const boleto = { ...dados, titulo: { valor_bruto: 1378.33, data_vencimento_atual: null, tipo_pagamento: "boleto", link_pagamento: null, pix_txid: null, linha_digitavel: "34191.23456 78901.234567 89012.345678 1 12340000137833" } };
  assertEquals(cobrancaAcerto(boleto).linhaBoleto, boleto.titulo.linha_digitavel);
  assertStringIncludes(montarEmailNf(boleto).text, boleto.titulo.linha_digitavel);
});
Deno.test("acerto incompleto falha em vez de enviar template de compra", () => {
  assertThrows(() => montarEmailNf({ ...dados, acerto: undefined }));
  assertThrows(() => montarEmailNf({ ...dados, assunto: null }));
});