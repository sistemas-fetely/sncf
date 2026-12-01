import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chaveIdempotenciaNf } from "./idempotencia.ts";

Deno.test("mesma fila, assunto e tentativa preservam a chave", async () => {
  const chave = await chaveIdempotenciaNf("fila-001184", "RETIFICAÇÃO — NF 001184", 2);
  assertEquals(await chaveIdempotenciaNf("fila-001184", "RETIFICAÇÃO — NF 001184", 2), chave);
  assertEquals(/^nf-email-cliente-fila-001184:[a-f0-9]{16}:2$/.test(chave), true);
});
Deno.test("retificação troca a chave mesmo com contador reiniciado", async () => {
  assertNotEquals(await chaveIdempotenciaNf("fila-001184", "NF 001184", 1),
    await chaveIdempotenciaNf("fila-001184", "RETIFICAÇÃO — NF 001184", 1));
});
Deno.test("reenvio legítimo do mesmo assunto troca a chave pela tentativa", async () => {
  assertNotEquals(await chaveIdempotenciaNf("fila-001184", "RETIFICAÇÃO — NF 001184", 2),
    await chaveIdempotenciaNf("fila-001184", "RETIFICAÇÃO — NF 001184", 3));
});
Deno.test("filas diferentes não compartilham a chave", async () => {
  assertNotEquals(await chaveIdempotenciaNf("fila-001184", "NF", 1), await chaveIdempotenciaNf("outra-fila", "NF", 1));
});