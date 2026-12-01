import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chaveDoEnvio } from "./idempotencia.ts";

for (const modelo of ["link-cobranca", "boleto-safra", "boleto-safra-lote", "cobranca-pedido", "regua-cobranca", "nf-entrega-boleto", "nf-pagamento", "pagamento-solicitacao", "pacote-fiscal-contador"]) {
  Deno.test(`${modelo}: chave inclui assunto final e carimbo do enfileiramento`, async () => {
    const base = `${modelo}-registro-1`;
    const carimbo = "2026-12-01T01:50:00.000Z";
    const chave = await chaveDoEnvio(modelo, base, "abc", carimbo);
    assertEquals(chave, `${base}:ba7816bf8f01cfea:${carimbo}`);
    assertEquals(await chaveDoEnvio(modelo, base, "abc", carimbo), chave);
    assertNotEquals(await chaveDoEnvio(modelo, base, "RETIFICAÇÃO abc", carimbo), chave);
    assertNotEquals(await chaveDoEnvio(modelo, base, "abc", "2026-12-01T01:51:00.000Z"), chave);
  });
}
Deno.test("outros modelos preservam a chave anterior sem alteração", async () => {
  assertEquals(await chaveDoEnvio("boas-vindas", "chave-original", "abc", 1), "chave-original");
});