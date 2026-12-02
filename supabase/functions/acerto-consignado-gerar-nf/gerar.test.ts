import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dadosAcerto, payloadAcerto, criterioAcerto, recusaAcerto, centroDasRemessas, alertaValorAcerto, valorEsperadoAcerto, type Acerto } from "./gerar.ts";
import { gerarTrs, recuperarNfDireta, desdeRecuperacao, type Registro } from "../_shared/nf-direta/gerar.ts";
import { transmitirTrs } from "../_shared/nf-direta/transmitir.ts";

const acerto: Acerto = { id: "a", numero: "ACE-202610-002", competencia: "2026-10-01", status: "confirmado", consignado_modelo: "consignacao_fiscal", pedido_sintetico_id: "p", nf_id: null, valor_total: 713.07, parceiro_id: "parceiro" };
const entrada = { naturezaId: 123, lojaId: 206045757, contato: { id: 456, numeroDocumento: "12.345.678/0001-90" }, itens: [{ sku: "A", codigo: "A", descricao: "Produto FIFO", produtoId: 789, quantidade: 3, valor: 237.69, origem: 2 }] };
const remessas = [{ numero: "000506", emitente_cnpj: "63591078000229", itens_json: [{ cfop: "6917" }] }, { numero: "000450", emitente_cnpj: "63591078000229", itens_json: [{ cfop: "5917" }] }];
const dados = dadosAcerto(acerto, entrada, remessas);
const nf = { id: 920, numero: "000920", situacao: 1, naturezaOperacao: { id: 123 }, loja: { id: 206045757 }, contato: { id: 456, numeroDocumento: "12345678000190" }, numeroPedidoLoja: "ACE-202610-002-R01", observacoes: "", valorNota: 713.07 };
const criterio = criterioAcerto(dados, desdeRecuperacao("2026-10-27T01:00:00Z"));
const semEspera = async (_ms: number) => {};

Deno.test("acerto manda natureza, loja SC e destinatário parceiro, nunca matriz", () => {
  const p = payloadAcerto(acerto, entrada, remessas, new Date("2026-10-27T01:00:00Z"));
  assertEquals(p.tipo, 1); assertEquals(p.finalidade, 1);
  assertEquals(p.naturezaOperacao, { id: 123 }); assertEquals(p.loja, { id: 206045757 });
  assertEquals(p.contato, { id: 456, numeroDocumento: "12345678000190" });
  assertEquals(p.dataOperacao, "2026-10-26 22:00:00");
  assertEquals(p.numeroPedidoLoja, "ACE-202610-002-R01");
});
Deno.test("preço FIFO, quantidade, produto e origem fiscal são preservados", () => {
  assertEquals(payloadAcerto(acerto, entrada, remessas).itens, [{ codigo: "A", produto: { id: 789 }, descricao: "Produto FIFO", unidade: "UN", quantidade: 3, valor: 237.69, tipo: "P", origem: 2 }]);
});
Deno.test("NF de venda sem frete e sem parcelas", () => {
  const p = payloadAcerto(acerto, entrada, remessas);
  assertEquals(p.parcelas, []); assertEquals(p.transporte, { fretePorConta: 9 });
});
Deno.test("observação identifica acerto, competência e as remessas 5917/6917", () => {
  const p = payloadAcerto(acerto, entrada, [...remessas, { ...remessas[0], numero: "999", itens_json: [{ cfop: "6114" }] }, remessas[0]]);
  assertEquals(p.observacoes, "Venda de mercadoria remetida em consignação — acerto ACE-202610-002 (competência 10/2026), ref. NF(s) de remessa 000506, 000450 · via SNCF.");
});
Deno.test("CD segue a remessa mais recente mesmo com CFOP em item não inicial", () => {
  const centros = [{ codigo: "SITE-SP", cnpj_emitente: "63591078000148" }, { codigo: "XPM-SC", cnpj_emitente: "63591078000229" }];
  assertEquals(centroDasRemessas([{ numero: "X", emitente_cnpj: "63591078000148", itens_json: [{ cfop: "6114" }, { cfop: "5917" }] }, ...remessas], centros), "SITE-SP");
  assertEquals(centroDasRemessas(remessas, centros), "XPM-SC");
  assertEquals(centroDasRemessas([], centros), "XPM-SC");
});
for (const status of ["rascunho", "liquidado", "cancelado"]) Deno.test(`recusa status ${status}`, () => assertStringIncludes(recusaAcerto({ ...acerto, status }) ?? "", "confirmado"));
Deno.test("recusa modelo não fiscal", () => assertStringIncludes(recusaAcerto({ ...acerto, consignado_modelo: "venda_com_acerto" }) ?? "", "consignação fiscal"));
Deno.test("recusa acerto sem pedido sintético", () => assertStringIncludes(recusaAcerto({ ...acerto, pedido_sintetico_id: null }) ?? "", "sem pedido sintético"));
Deno.test("NF vinculada recusa com o número real", () => assertEquals(recusaAcerto({ ...acerto, nf_id: "nf" }, "000920"), "Acerto já tem NF nº 000920"));
Deno.test("origem fiscal ausente recusa antes de criar", () => { assertThrows(() => payloadAcerto(acerto, { ...entrada, itens: [{ ...entrada.itens[0], origem: NaN }] }, remessas), Error, "sem origem fiscal"); });
Deno.test("payload preserva as quatro casas FIFO 22,9750 e 11,4317", () => {
  const itens = [22.9750, 11.4317].map(valor => ({ ...entrada.itens[0], quantidade: 1, valor }));
  assertEquals(payloadAcerto(acerto, { ...entrada, itens }, remessas).itens.map(i => i.valor), [22.9750, 11.4317]);
});
Deno.test("total esperado arredonda cada linha antes de somar, incluindo meio centavo", () => {
  const itens = [22.9750, 11.4317, 1.005].map(valor => ({ ...entrada.itens[0], quantidade: 1, valor }));
  assertEquals(valorEsperadoAcerto(itens), 35.42);
});
Deno.test("divergência maior que 0,02 gera alerta sem impedir payload ou substituir total NF-e", () => {
  const a = { ...acerto, valor_total: 1378.33 };
  const e = { ...entrada, itens: [{ ...entrada.itens[0], quantidade: 10, valor: 137.8241 }] };
  const d = dadosAcerto(a, e, remessas);
  assertEquals(d.valorEsperado, 1378.24);
  assertEquals(payloadAcerto(a, e, remessas).itens[0].valor, 137.8241);
  assertEquals(alertaValorAcerto(a, 1378.24) != null, true);
});
Deno.test("divergência até 0,02 não gera alerta, acima gera", () => {
  assertEquals(alertaValorAcerto(acerto, 713.09), null);
  assertEquals(alertaValorAcerto(acerto, 713.05), null);
  assertEquals(alertaValorAcerto(acerto, 713.10) != null, true);
  assertEquals(alertaValorAcerto(acerto, 713.04) != null, true);
});
Deno.test("recuperação usa o total das linhas mesmo quando o acerto diverge", async () => {
  const d = dadosAcerto({ ...acerto, valor_total: 713.20 }, entrada, remessas);
  assertEquals(criterioAcerto(d, criterio.desde).valorEsperado, 713.07);
  assertEquals(await recuperarNfDireta({ get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : nf }) }, criterioAcerto(d, criterio.desde), semEspera), { achou: 920 });
});
Deno.test("total 1.378,33 em geração, recuperação e transmissão, nunca a soma crua 1.378,24", async () => {
  // Fixture aritmética: 18 meios centavos explicam os R$0,09 de diferença.
  const itens = [...Array.from({ length: 18 }, () => ({ ...entrada.itens[0], quantidade: 1, valor: 22.9750 })), { ...entrada.itens[0], quantidade: 1, valor: 964.69 }];
  const a = { ...acerto, numero: "ACE-202611-002", valor_total: 1378.33 };
  const d = dadosAcerto(a, { ...entrada, itens }, remessas);
  assertEquals(Math.round(itens.reduce((s, i) => s + i.quantidade * i.valor, 0) * 100) / 100, 1378.24);
  assertEquals(d.valorEsperado, 1378.33);
  const posts: string[] = [], eventos: string[] = [];
  let enviada = false;
  const bling = {
    get: async (p: string) => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, numeroPedidoLoja: `${a.numero}-R01`, valorNota: 1378.33, situacao: enviada ? 6 : 1 } }),
    post: async (p: string) => { posts.push(p); enviada = p.endsWith("/enviar"); return { data: { id: 920 } }; },
  };
  const r = await gerarTrs(d, true, { bling, registrar: async () => {}, evento: async e => { eventos.push(e); }, esperar: semEspera });
  assertEquals(r.alertas, []);
  const t = await transmitirTrs({ ...r, erro: null, automatico: true, naturezaId: d.naturezaId, valorEsperado: d.valorEsperado }, { bling, reservar: async () => true, registrar: async () => {}, evento: async e => { eventos.push(e); } });
  assertEquals(t.status, "transmitida");
  assertEquals(posts, ["/nfe/920/enviar"]);
  assertEquals(eventos.some(e => e.includes("diverge")), false);
});
Deno.test("destinatário sem CNPJ recusa antes de criar", () => { assertThrows(() => dadosAcerto(acerto, { ...entrada, contato: { id: 456, numeroDocumento: "" } }, remessas), Error, "CNPJ"); });
Deno.test("recupera por referência R01 mesmo sem observação", async () => {
  assertEquals(await recuperarNfDireta({ get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : nf }) }, criterio, semEspera), { achou: 920 });
});
Deno.test("recupera pela observação mesmo sem numeroPedidoLoja", async () => {
  assertEquals(await recuperarNfDireta({ get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, numeroPedidoLoja: "", observacoes: "Venda do acerto ACE-202610-002" } }) }, criterio, semEspera), { achou: 920 });
});
for (const [nome, campos] of [
  ["natureza", { naturezaOperacao: { id: 999 } }], ["loja", { loja: { id: 999 } }],
  ["contato", { contato: { id: 999, numeroDocumento: "12345678000190" } }], ["CNPJ", { contato: { id: 456, numeroDocumento: "63591078000148" } }],
  ["referência", { numeroPedidoLoja: "ACE-202611-002-R01" }], ["valor", { valorNota: 713.10 }],
] as const) Deno.test(`recuperação não aceita ${nome} divergente`, async () => {
  assertEquals(await recuperarNfDireta({ get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, ...campos } }) }, criterio, semEspera), { nenhuma: true });
});
Deno.test("tolerância da recuperação é de R$0,02", async () => {
  assertEquals(await recuperarNfDireta({ get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, valorNota: 713.09 } }) }, criterio, semEspera), { achou: 920 });
});
for (const [nome, campos] of [["loja", { loja: undefined }], ["valor", { valorNota: undefined }], ["contato", { contato: undefined }]] as const) Deno.test(`recuperação sem ${nome} não libera criação por falta de prova`, async () => {
  let posts = 0;
  const bling = { get: async (p: string) => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, ...campos } }), post: async () => { posts++; return {}; } };
  assertEquals(await recuperarNfDireta(bling, criterio, semEspera), { incompleta: true });
  await assertRejects(() => gerarTrs(dados, true, { bling, registrar: async () => {}, evento: async () => {}, esperar: semEspera }), Error, "Não foi possível confirmar");
  assertEquals(posts, 0);
});
Deno.test("recuperação ambígua não cria segunda NF", async () => {
  let posts = 0;
  await assertRejects(() => gerarTrs(dados, true, { bling: { get: async p => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }, { id: 921 }] : nf }), post: async () => { posts++; return {}; } }, registrar: async () => {}, evento: async () => {}, esperar: semEspera }), Error, "Não foi possível confirmar");
  assertEquals(posts, 0);
});
Deno.test("504 recupera NF do parceiro sem repetir criação e transmite uma única vez", async () => {
  const posts: string[] = [], registros: Registro[] = [];
  let enviada = false;
  const bling = { get: async (p: string) => ({ data: p.startsWith("/nfe?") ? [{ id: 920 }] : { ...nf, situacao: enviada ? 6 : 1 } }), post: async (p: string) => {
    posts.push(p);
    if (p === "/nfe") throw new Error("HTTP 504");
    enviada = true; return { data: {} };
  } };
  const r = await gerarTrs(dados, false, { bling, registrar: async r => { registros.push(r); }, evento: async () => {}, esperar: semEspera });
  assertEquals(r.bling_nfe_id, 920);
  const enviado = await transmitirTrs({ ...r, erro: null, automatico: true, naturezaId: 123, valorEsperado: 713.07 }, { bling, reservar: async () => true, registrar: async r => { registros.push(r); }, evento: async () => {} });
  assertEquals(enviado.status, "transmitida"); assertEquals(posts, ["/nfe", "/nfe/920/enviar"]);
  assertEquals(registros[0].bling_nfe_id, 920);
});