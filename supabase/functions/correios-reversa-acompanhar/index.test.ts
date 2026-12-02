import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
Deno.env.set("SUPABASE_URL", "http://x"); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "x");
const { extrairStatus, horaBrasilia } = await import("./index.ts");
Deno.test("extrai status do item da pré-postagem v2", () => {
  assertEquals(extrairStatus({ itens: [{ statusAtual: 4, descStatusAtual: "Expirado", dataHoraStatusAtual: "2026-11-22T00:09:29", prazoPostagem: "2026-11-21", logisticaReversa: "S" }] }),
    { reversa_status_cod: 4, reversa_status: "Expirado", reversa_status_em: "2026-11-22T00:09:29-03:00", reversa_prazo_postagem: "2026-11-21" });
  assertEquals(extrairStatus({ itens: [] }), null);
});
Deno.test("hora sem fuso vira Brasília; com fuso preserva", () => {
  assertEquals(horaBrasilia("2026-11-22T00:09:29Z"), "2026-11-22T00:09:29Z");
  assertEquals(horaBrasilia(""), null);
});
