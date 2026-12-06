import { describe, expect, it } from "vitest";
import { opcoesFacetadas } from "./opcoesFacetadas";

const L = [
  { g: "Velas", c: "Le Moment", s: 1 }, { g: "Velas", c: "Le Moment", s: 0 },
  { g: "Velas", c: "Fairytale", s: 1 }, { g: "Pratos", c: "Célébrée", s: 1 },
];
const run = (g: string[], c: string[], soSaldo = false) => opcoesFacetadas(L, {
  grupo: { valor: (l) => l.g, selecionados: g }, colecao: { valor: (l) => l.c, selecionados: c },
}, (l) => !soSaldo || l.s > 0);

describe("opcoesFacetadas", () => {
  it("grupo restringe coleções, mas não as próprias opções de grupo", () => {
    const r = run(["Velas"], []);
    expect(r.colecao).toEqual([{ valor: "Fairytale", qtd: 1 }, { valor: "Le Moment", qtd: 2 }]);
    expect(r.grupo.map((o) => o.valor)).toEqual(["Pratos", "Velas"]);
  });
  it("coleção restringe grupos (ordem inversa)", () => {
    expect(run([], ["Célébrée"]).grupo).toEqual([{ valor: "Pratos", qtd: 1 }]);
  });
  it("respeita o filtro base (saldo) nas contagens", () => {
    expect(run(["Velas"], [], true).colecao).toEqual([{ valor: "Fairytale", qtd: 1 }, { valor: "Le Moment", qtd: 1 }]);
  });
  it("opção marcada sem produtos aparece com 0", () => {
    expect(run(["Pratos"], ["Fairytale"]).colecao).toEqual([{ valor: "Célébrée", qtd: 1 }, { valor: "Fairytale", qtd: 0 }]);
  });
});
