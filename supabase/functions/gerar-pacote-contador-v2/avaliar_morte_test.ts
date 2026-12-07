import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
const servir = Deno.serve;
(Deno as any).serve = () => {};
const { avaliarMorte } = await import("./index.ts");
(Deno as any).serve = servir;

const agora = Date.parse("2026-12-07T20:00:00Z");
const velho = new Date(agora - 120_000).toISOString();
const base = { execucao_id: "x", pausado: false, atualizado_em: velho, proxima: 400, etapa: "zip", entradas: new Array(1306) };

Deno.test("pausa de orçamento não conta como morte", () => {
  assertEquals(avaliarMorte({ ...base, pausado: true, morte_ponto: 400, mortes_mesmo_ponto: 2 }, agora), { patch: {}, erro: null });
});
Deno.test("heartbeat vivo não conta", () => {
  assertEquals(avaliarMorte({ ...base, atualizado_em: new Date(agora - 10_000).toISOString() }, agora).patch, {});
});
Deno.test("morte no mesmo ponto incrementa", () => {
  const r = avaliarMorte({ ...base, morte_ponto: 400, mortes_mesmo_ponto: 1 }, agora);
  assertEquals(r.patch, { morte_ponto: 400, mortes_mesmo_ponto: 2 }); assertEquals(r.erro, null);
});
Deno.test("ponto diferente reinicia em 1", () => {
  assertEquals(avaliarMorte({ ...base, morte_ponto: 200, mortes_mesmo_ponto: 2 }, agora).patch, { morte_ponto: 400, mortes_mesmo_ponto: 1 });
});
Deno.test("primeira morte sem registro anterior começa em 1", () => {
  assertEquals(avaliarMorte(base, agora).patch, { morte_ponto: 400, mortes_mesmo_ponto: 1 });
});
Deno.test("3ª morte no mesmo ponto vira erro", () => {
  const r = avaliarMorte({ ...base, morte_ponto: 400, mortes_mesmo_ponto: 2 }, agora);
  assertEquals(r.patch.mortes_mesmo_ponto, 3);
  assertEquals(r.erro, "Geração interrompida 3 vezes no mesmo ponto (arquivo 400 de 1306, etapa zip) — provável falta de memória/tempo na rotina. Gere uma nova versão ou reduza o limite de parte.");
});
