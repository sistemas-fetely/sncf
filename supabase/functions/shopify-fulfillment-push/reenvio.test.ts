import { assertEquals } from "jsr:@std/assert@1";
import { decidirJanelaFulfillado, rastreioVigente, shopifyDoReenvio } from "./reenvio.ts";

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
Deno.test("rastreio anterior ao reenvio nao e vigente; posterior e", () => {
  const m = new Map([["p1", "2026-12-01T23:43:06Z"]]);
  assertEquals(rastreioVigente({ pedido_id: "p1", criado_em: "2026-10-13T18:20:17Z" }, m), false);
  assertEquals(rastreioVigente({ pedido_id: "p1", criado_em: "2026-12-02T10:00:00Z" }, m), true);
  assertEquals(rastreioVigente({ pedido_id: "p2", criado_em: "2026-10-13T18:20:17Z" }, m), true);
});
Deno.test("ponte Shopify: devolucao primeiro, NF original como alternativa", () => {
  assertEquals(shopifyDoReenvio("6763057774651", "999"), "6763057774651");
  assertEquals(shopifyDoReenvio(null, " 6763057774651 "), "6763057774651");
  assertEquals(shopifyDoReenvio("", null), null);
});
