import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chaveIdempotenciaResend } from "../_shared/resend-idempotencia.ts";

for (const prefixo of ["comissao-extrato", "comissao-lembrete", "comissao-posicao"]) {
  Deno.test(`${prefixo}: sem contador usa o timestamp enfileirado, estável no mesmo envio`, async () => {
    const base = `${prefixo}-registro-1`;
    const carimbo = "2026-12-01T01:50:00.000Z";
    const chave = await chaveIdempotenciaResend(base, "abc", carimbo);
    assertEquals(chave, `${base}:ba7816bf8f01cfea:${carimbo}`);
    assertEquals(await chaveIdempotenciaResend(base, "abc", carimbo), chave);
    assertNotEquals(await chaveIdempotenciaResend(base, "abc", "2026-12-01T01:51:00.000Z"), chave);
    assertNotEquals(await chaveIdempotenciaResend(base, "RETIFICAÇÃO abc", carimbo), chave);
  });
}