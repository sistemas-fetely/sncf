import { assertEquals } from "jsr:@std/assert@1";
import { mapaCodigoSistema } from "./produto-codigo.ts";

// deno-lint-ignore no-explicit-any
function fakeSb(tabelas: Record<string, any[]>) {
  return {
    from(t: string) {
      // deno-lint-ignore no-explicit-any
      const filtros: ((r: any) => boolean)[] = [];
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { filtros.push((r) => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { filtros.push((r) => v.includes(r[c])); return Promise.resolve({ data: (tabelas[t] ?? []).filter((r) => filtros.every((f) => f(r))), error: null }); },
      };
      return q;
    },
  };
}

Deno.test("mapaCodigoSistema: tabela vence, cai no codigo_externo, ausente fica fora", async () => {
  const sb = fakeSb({
    produto_codigo_sistema: [{ sku: "A", sistema: "XPM", codigo: "A-XPM" }, { sku: "B", sistema: "Bling", codigo: "B-BL" }],
    sncf_produtos: [{ sku: "A", codigo_externo: "A-EXT" }, { sku: "B", codigo_externo: "B-EXT" }, { sku: "C", codigo_externo: " " }],
  });
  const m = await mapaCodigoSistema(sb, ["A", "B", "C"], "XPM");
  assertEquals(m.get("A"), "A-XPM");
  assertEquals(m.get("B"), "B-EXT");
  assertEquals(m.has("C"), false);
});
