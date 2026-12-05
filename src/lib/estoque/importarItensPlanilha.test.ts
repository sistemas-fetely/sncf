import { describe, expect, it } from "vitest";
import { importarItensPlanilha, resolverCodigo, textoParaMatriz } from "./importarItensPlanilha";

describe("importarItensPlanilha", () => {
  it("planilha com título, cabeçalho Produto|SKU|Kits, categoria, subtotal e total", () => {
    const r = importarItensPlanilha([
      ["Pedido de reposição SP", "", ""],
      ["Produto", "SKU", "Kits"],
      ["PRATOS E BOWLS", "", ""],
      ["Prato raso dourado", "2169", "3"],
      ["Bowl azul", "BOWL.AZ", "2"],
      ["Subtotal PRATOS E BOWLS", "", "5"],
      ["", "", ""],
      ["TOTAL GERAL", "", "5"],
    ]);
    expect(r.linhas.map((l) => [l.codigo, l.quantidade])).toEqual([["2169", 3], ["BOWL.AZ", 2]]);
    expect(r.erros).toEqual([]);
    expect(r.ignoradas).toHaveLength(6);
  });
  it("formato antigo SKU<TAB>qtd sem cabeçalho", () => {
    const r = importarItensPlanilha(textoParaMatriz("ABC.1\t4\nXYZ-2\t10"));
    expect(r.linhas.map((l) => [l.codigo, l.quantidade])).toEqual([["ABC.1", 4], ["XYZ-2", 10]]);
  });
  it("soma linhas repetidas do mesmo código", () => {
    const r = importarItensPlanilha([["A", "2"], ["B", "1"], ["a", "3"]]);
    expect(r.linhas.map((l) => [l.codigo, l.quantidade])).toEqual([["A", 5], ["B", 1]]);
  });
  it("quantidade 0 ignorada; -1 e 1,5 viram erro", () => {
    const r = importarItensPlanilha([["A", "0"], ["B", "-1"], ["C", "1,5"]]);
    expect(r.linhas).toEqual([]);
    expect(r.ignoradas.map((i) => i.linhaOrigem)).toEqual([1]);
    expect(r.erros.map((e) => e.codigo)).toEqual(["B", "C"]);
  });
});

describe("resolverCodigo", () => {
  const ps = [
    { sku: "PR.DOU", cod_cadastro: "02169", ean: "7890000000001" },
    { sku: "2169X", cod_cadastro: "2169X", ean: null },
  ];
  it("sku, cod_cadastro com zeros e EAN", () => {
    expect(resolverCodigo("pr.dou", ps)?.sku).toBe("PR.DOU");
    expect(resolverCodigo("2169", ps)?.sku).toBe("PR.DOU");
    expect(resolverCodigo("7890000000001", ps)?.sku).toBe("PR.DOU");
    expect(resolverCodigo("999", ps)).toBeNull();
  });
});
