import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { semDocumentoFiscal } from "./nf-cache-storage.ts";
const chave = "3".repeat(44);
Deno.test("cancelada sem chave não tem documento fiscal", () => {
  assertEquals(semDocumentoFiscal({ situacao: "cancelada", chave_acesso: null }), true);
  assertEquals(semDocumentoFiscal({ situacao: "cancelada", chave_acesso: "" }), true);
  assertEquals(semDocumentoFiscal({ situacao: "cancelada", chave_acesso: "123" }), true);
});
Deno.test("cancelada com chave de 44 dígitos tem documento", () => {
  assertEquals(semDocumentoFiscal({ situacao: "cancelada", chave_acesso: chave }), false);
});
Deno.test("autorizada sem chave não entra na regra", () => {
  assertEquals(semDocumentoFiscal({ situacao: "autorizada", chave_acesso: null }), false);
});
