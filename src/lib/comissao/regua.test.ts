import { describe, expect, it } from "vitest";
import { rotuloFaixaDesconto, rotuloTaxaFixa } from "./regua";

describe("rotuloTaxaFixa", () => {
  it("mostra a taxa fixa de 5% no lugar do corte em pontos percentuais", () => {
    expect(rotuloTaxaFixa(5)).toBe("taxa fixa 5%");
  });

  it("preserva decimais no padrão brasileiro", () => {
    expect(rotuloTaxaFixa("5.5")).toBe("taxa fixa 5,5%");
  });

  it("aceita taxa zero como taxa fixa válida", () => {
    expect(rotuloTaxaFixa(0)).toBe("taxa fixa 0%");
  });

  it("devolve null para a faixa continuar mostrando o ajuste em p.p.", () => {
    expect(rotuloTaxaFixa(null)).toBeNull();
    expect(rotuloTaxaFixa(undefined)).toBeNull();
    expect(rotuloTaxaFixa("")).toBeNull();
  });

  it("apresenta a faixa sem teto como 15% ou mais", () => {
    expect(rotuloFaixaDesconto(15, null)).toBe("15% ou mais");
    expect(rotuloFaixaDesconto(10, 15)).toBe("10% a 15%");
  });
});
