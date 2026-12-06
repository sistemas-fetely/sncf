import { describe, expect, it } from "vitest";
import { aplicarLote, mesclarItens, motivoTetoIndisponivel, qtdPelaRegra } from "./catalogoLote";

const l = (sku: string, o: Partial<Parameters<typeof qtdPelaRegra>[0]> = {}) => ({ sku, inner_kits: null, disp_origem: 0, ...o });

describe("regras do lote", () => {
  it("quantidade fixa", () => expect(qtdPelaRegra(l("A"), { tipo: "fixa", x: 3 })).toBe(3));
  it("X inners, inner vazio = 1", () => {
    expect(qtdPelaRegra(l("A", { inner_kits: 12 }), { tipo: "inners", x: 2 })).toBe(24);
    expect(qtdPelaRegra(l("A"), { tipo: "inners", x: 2 })).toBe(2);
  });
  it("todo o saldo da origem", () => expect(qtdPelaRegra(l("A", { disp_origem: 17 }), { tipo: "saldo" })).toBe(17));
  it("completa até o teto descontando destino e trânsito", () => {
    expect(qtdPelaRegra(l("A", { teto: 20, disp_destino_regua: 5, em_transito: 3 }), { tipo: "teto" })).toBe(12);
    expect(qtdPelaRegra(l("A", { teto: 4, disp_destino_regua: 5 }), { tipo: "teto" })).toBe(0);
  });
  it("teto só para Site SP com régua", () => {
    expect(motivoTetoIndisponivel("XPM-SC", [l("A", { teto: 5 })])).toMatch(/Site SP/);
    expect(motivoTetoIndisponivel("SITE-SP", [l("A")])).toMatch(/mín\/teto/);
    expect(motivoTetoIndisponivel("SITE-SP", [l("A", { teto: 5 })])).toBeNull();
  });
  it("Física corta no saldo e conta os cortados; Regularização não corta", () => {
    const linhas = [l("A", { disp_origem: 2 }), l("B", { disp_origem: 10 })];
    expect(aplicarLote(linhas, { tipo: "fixa", x: 5 }, true)).toEqual({ qtds: { A: 2, B: 5 }, cortados: 1 });
    expect(aplicarLote(linhas, { tipo: "fixa", x: 5 }, false)).toEqual({ qtds: { A: 5, B: 5 }, cortados: 0 });
  });
});

describe("mesclarItens", () => {
  it("SKU repetido substitui a quantidade, novo entra no fim, linha vazia sai", () => {
    const r = mesclarItens(
      [{ sku: "A", nome: "a", quantidade: 4 }, { sku: "", nome: "", quantidade: 1 }],
      [{ sku: "A", quantidade: 9 }, { sku: "B", nome: "b", quantidade: 2 }, { sku: "C", quantidade: 0 }],
    );
    expect(r.itens).toEqual([{ sku: "A", nome: "a", quantidade: 9 }, { sku: "B", nome: "b", quantidade: 2 }]);
    expect(r).toMatchObject({ novos: 1, atualizados: 1 });
  });
});
