import { describe, it, expect } from "vitest";
import { canaisDaSuperficie } from "./conciliacaoSuperficie";
import { contadoresConciliacao } from "./abasConciliacao";

describe("superfície da conciliação", () => {
  it("SNCF sai dos canais de Divergências", () => {
    const dim = [{ slug: "SNCF" }, { slug: "Bling" }, { slug: "Mercado Livre" }];
    const regras = [
      { onde_resolver: "SNCF", superficie: "pendencia_cadastro" },
      { onde_resolver: "Bling", superficie: "divergencias" },
      { onde_resolver: "Bling", superficie: "destinos" },
      { onde_resolver: "Mercado Livre", superficie: "divergencias" },
    ];
    expect(canaisDaSuperficie(dim, regras).map(d => d.slug)).toEqual(["Bling", "Mercado Livre"]);
  });
  it("Ajustes soma mudanças e alertas NF, separados", () => {
    const c = contadoresConciliacao(null, 12, 1583, 190);
    expect(c.ajustes).toBe(202);
    expect(c.ajustesMudancas).toBe(12);
    expect(c.ajustesAlertasNf).toBe(190);
    expect(c.saida).toBe(1583);
  });
});
