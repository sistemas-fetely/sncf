import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { provaPixLink, alertaPreAutorizacao, estadoAguardandoLink, baixarTituloPixLink } from "./pix-link.ts";
Deno.test("VD-0145 usa transactionId da charge paga, não NSU interno", () => {
  assertEquals(provaPixLink([{ chargeStatus: 2, transactions: [{ transactionId: "ignorar" }] }, { chargeStatus: 1, nsu: "000000170", transactions: [{ transactionId: "e625891c-..." }] }]), "e625891c-...");
});
Deno.test("endToEndId tem prioridade", () => assertEquals(provaPixLink([{ chargeStatus: 1, nsu: "170", transactions: [{ endToEndId: "E123", transactionId: "tx" }] }]), "E123"));
Deno.test("NSU é o último recurso", () => assertEquals(provaPixLink([{ chargeStatus: 1, nsu: "000000170", transactions: [] }]), "000000170"));
Deno.test("charge não paga não fornece prova", () => assertEquals(provaPixLink([{ chargeStatus: 2, nsu: "170" }]), null));
Deno.test("status 2 do link PIX não é pré-autorização", () => { assertEquals(alertaPreAutorizacao(true, true), false); assertEquals(alertaPreAutorizacao(false, true), true); });
Deno.test("espera PIX limpa erro antigo, cartão preserva", () => { assertEquals(estadoAguardandoLink(true), { erro: null }); assertEquals(estadoAguardandoLink(false), {}); });

Deno.test("PIX de acordo baixa o título com prova e sem provisão", async () => {
  const chamadas: unknown[] = [];
  const sb = { rpc: async (nome: string, args: Record<string, unknown>) => { chamadas.push({ nome, args }); return { data: { ok: true }, error: null }; } };
  await baixarTituloPixLink(sb, { titulo_id: "filho", valor: 100, gateway_link_id: "link" }, { id: "charge", data: "2026-11-30" }, 100, "E123");
  assertEquals(chamadas, [{ nome: "marcar_titulo_pago", args: { p_titulo_id: "filho", p_data_pagamento: "2026-11-30", p_observacao: "PIX via link Safrapay · link link · charge charge", p_autorizacao_cartao: "E123" } }]);
});
Deno.test("PIX de título tolera um centavo, recusa dois antes da RPC", async () => {
  let chamadas = 0;
  const sb = { rpc: async () => { chamadas++; return { data: { ok: true }, error: null }; } };
  const link = { titulo_id: "filho", valor: 100, gateway_link_id: "link" };
  const paga = { id: "charge", data: "2026-11-30" };
  await baixarTituloPixLink(sb, link, paga, 100.01, "E123");
  await assertRejects(() => baixarTituloPixLink(sb, link, paga, 100.02, "E123"), Error, "difere");
  assertEquals(chamadas, 1);
});
Deno.test("PIX de título propaga erro da RPC e ok=false", async () => {
  const link = { titulo_id: "filho", valor: 100, gateway_link_id: "link" };
  const paga = { id: "charge", data: "2026-11-30" };
  await assertRejects(() => baixarTituloPixLink({ rpc: async () => ({ data: null, error: { message: "erro real" } }) }, link, paga, 100, "E123"), Error, "erro real");
  await assertRejects(() => baixarTituloPixLink({ rpc: async () => ({ data: { ok: false, erro: "título fechado" }, error: null }) }, link, paga, 100, "E123"), Error, "título fechado");
});