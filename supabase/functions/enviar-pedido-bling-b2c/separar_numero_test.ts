import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
const bloco = (ini: string, fim: string) => src.slice(src.indexOf(ini), src.indexOf(fim, src.indexOf(ini)));
const code = bloco("const limparTexto", ";\n\n") + ";\n" +
  bloco("function separarNumero(", "Deno.serve(").replace(/: \{[^)]*?\} \{/, " {").replace(/\(address1: string \| null\)/, "(address1)").replace(/\(numero: string\): boolean/, "(numero)");
const codeJs = code.replace("(v: unknown): string =>", "(v) =>");
const { separarNumero, numeroSemAlgarismo } = new Function(`${codeJs}; return { separarNumero, numeroSemAlgarismo };`)();
const trava = (a: string) => { const r = separarNumero(a); return r.viaDelimitador && numeroSemAlgarismo(r.numero); };
const D = "\u2060";

Deno.test("nome no campo numero trava", () => {
  assertEquals(trava(`Rua Brasílio Itiberê, ${D}Ketlin Bruehmueller`), true);
  assertEquals(separarNumero(`Rua Brasílio Itiberê, ${D}Ketlin Bruehmueller`).logradouro, "Rua Brasílio Itiberê");
  assertEquals(trava(`Rua Senador Salgado Filho, 510 602, ${D}Sandra Silva Pereira`), true);
});
Deno.test("numero pelo delimitador passa", () => {
  assertEquals(separarNumero(`Avenida Paulista, ${D}1578`), { logradouro: "Avenida Paulista", numero: "1578", viaDelimitador: true });
  assertEquals(trava(`Avenida Paulista, ${D}1578`), false);
  assertEquals(trava(`Rua X, ${D}S/N`), false);
  assertEquals(trava(`Rua X, ${D}sem número`), false);
});
Deno.test("sem U+2060 mantem heuristica", () => {
  assertEquals(separarNumero("Rua Y 45"), { logradouro: "Rua Y", numero: "45", viaDelimitador: false });
});
