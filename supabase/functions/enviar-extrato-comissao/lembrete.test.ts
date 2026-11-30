import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { podeLembrar, validadeLinkLembrete } from "./lembrete.ts";
const agora = new Date("2026-11-30T11:00:00Z");
const e = { fase: "aguardando_documento", prazo: "2026-11-10", ultimo_lembrete_em: null };
Deno.test("lembrete só após o dia 10 e na fase 2", () => {
  assertEquals(podeLembrar(e, agora), true);
  assertEquals(podeLembrar({ ...e, prazo: "2026-11-30" }, agora), false);
  for (const fase of ["fechado", "documento_divergente", "documento_conferido_sem_contraparte", "pronto_para_titulo", "titulo_aberto"]) assertEquals(podeLembrar({ ...e, fase }, agora), false);
});
Deno.test("não reenvia antes de sete dias completos, reenvia no limite", () => {
  assertEquals(podeLembrar({ ...e, ultimo_lembrete_em: "2026-11-23T11:00:01Z" }, agora), false);
  assertEquals(podeLembrar({ ...e, ultimo_lembrete_em: "2026-11-23T11:00:00Z" }, agora), true);
});
Deno.test("reenvio manual recente também impede lembrete por sete dias", () => {
  assertEquals(podeLembrar({ ...e, enviado_em: "2026-11-28T11:00:00Z", ultimo_lembrete_em: "2026-11-20T11:00:00Z" }, agora), false);
  assertEquals(podeLembrar({ ...e, enviado_em: "2026-11-23T11:00:00Z" }, agora), true);
});
Deno.test("vencimento segue o dia brasileiro, não o UTC", () => {
  assertEquals(podeLembrar({ ...e, prazo: "2026-11-29" }, new Date("2026-11-30T02:00:00Z")), false);
});
Deno.test("lembrete de competência antiga nunca envia link vencido e preserva validade maior", () => {
  assertEquals(validadeLinkLembrete("2026-10-30T03:00:00Z", agora), "2026-12-15T11:00:00.000Z");
  assertEquals(validadeLinkLembrete("2026-12-20T03:00:00Z", agora), "2026-12-20T03:00:00.000Z");
});