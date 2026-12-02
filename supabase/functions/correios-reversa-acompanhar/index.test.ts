import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
Deno.env.set("SUPABASE_URL", "http://x"); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "x");
const { numeroPedido, envelope } = await import("./index.ts");
Deno.test("numeroPedido extrai os 9 dígitos do AP", () => {
  assertEquals(numeroPedido("AP727491537BR"), "727491537");
  assertEquals(numeroPedido("ap806662980br"), "806662980");
  assertEquals(numeroPedido("AP12BR"), null);
});
Deno.test("envelope usa busca H e solicitação A", () => {
  const e = envelope("123", "727491537");
  for (const t of ["<tipoBusca>H</tipoBusca>", "<tipoSolicitacao>A</tipoSolicitacao>", "<numeroPedido>727491537</numeroPedido>", "<codAdministrativo>123</codAdministrativo>"]) assertEquals(e.includes(t), true);
});
