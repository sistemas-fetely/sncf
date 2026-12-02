import { assertEquals } from "jsr:@std/assert@1";
import { decidirJanelaFulfillado, shopifyDoReenvio } from "./reenvio.ts";

const agora = Date.parse("2026-12-02T00:00:00Z");
const dias = (n: number) => new Date(agora - n * 86_400_000).toISOString();

Deno.test("reenvio com 53 dias entra na correcao", () => {
  assertEquals(decidirJanelaFulfillado(dias(53), true, agora), "entra");
});
Deno.test("reenvio com 65 dias fica fora da Admin API (aviso, sem API)", () => {
  assertEquals(decidirJanelaFulfillado(dias(65), true, agora), "fora_janela_api");
});
Deno.test("pedido sem reenvio com mais de 30 dias continua fora", () => {
  assertEquals(decidirJanelaFulfillado(dias(31), false, agora), "fora");
  assertEquals(decidirJanelaFulfillado(dias(53), false, agora), "fora");
  assertEquals(decidirJanelaFulfillado(dias(10), false, agora), "entra");
});
Deno.test("ponte Shopify: devolucao primeiro, NF original como alternativa", () => {
  assertEquals(shopifyDoReenvio("6763057774651", "999"), "6763057774651");
  assertEquals(shopifyDoReenvio(null, " 6763057774651 "), "6763057774651");
  assertEquals(shopifyDoReenvio("", null), null);
});
