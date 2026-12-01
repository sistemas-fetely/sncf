import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chaveIdempotenciaResend } from "../_shared/resend-idempotencia.ts";

Deno.test("NF XPM: formato exato SHA-256 de 16 caracteres e estabilidade na tentativa", async () => {
  const chave = await chaveIdempotenciaResend("nf-email-xpm-fila-1184", "abc", 2);
  assertEquals(chave, "nf-email-xpm-fila-1184:ba7816bf8f01cfea:2");
  assertEquals(await chaveIdempotenciaResend("nf-email-xpm-fila-1184", "abc", 2), chave);
});
Deno.test("NF XPM: retificação e nova tentativa diferenciam o reenvio", async () => {
  const inicial = await chaveIdempotenciaResend("nf-email-xpm-fila-1184", "NF 001184", 1);
  assertNotEquals(await chaveIdempotenciaResend("nf-email-xpm-fila-1184", "RETIFICAÇÃO — NF 001184", 1), inicial);
  assertNotEquals(await chaveIdempotenciaResend("nf-email-xpm-fila-1184", "NF 001184", 2), inicial);
});