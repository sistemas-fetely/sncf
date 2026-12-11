import { describe, expect, it } from "vitest";
import { tagBonificado } from "./tagBonificado";

describe("tagBonificado", () => {
  it("garantia → laranja", () => {
    const t = tagBonificado({ natureza: "garantia", motivo_nome: "Avaria em Transporte" });
    expect(t.rotulo).toBe("Bonificado · Garantia"); expect(t.classe).toContain("bonif-garantia"); expect(t.motivo).toBe("Avaria em Transporte");
  });
  it("marketing → roxo", () => expect(tagBonificado({ natureza: "marketing", motivo_nome: "Brinde" }).classe).toContain("bonif-marketing"));
  it("erro interno → vermelho", () => {
    const t = tagBonificado({ natureza: "erro_interno", motivo_nome: "x" });
    expect(t.rotulo).toBe("Bonificado · Erro interno"); expect(t.classe).toContain("destructive");
  });
  it("sem concessão → neutro, sem natureza", () => {
    const t = tagBonificado(null);
    expect(t.rotulo).toBe("Bonificado"); expect(t.natureza).toBeNull();
    expect(tagBonificado({ natureza: "outra", motivo_nome: "y" }).rotulo).toBe("Bonificado");
  });
});
