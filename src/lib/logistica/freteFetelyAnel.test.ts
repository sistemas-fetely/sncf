import { describe, expect, it } from "vitest";
import { filtrarSetores, formatarCep, margemAnel, setorDaFaixa } from "./freteFetelyAnel";

const setores = [
  { id: "s1", cep_ini: 1100000, cep_fim: 1199999, faixa: "Anel 1 · até 10 km · setor 011", anel_id: "A1" },
  { id: "s2", cep_ini: 6000000, cep_fim: 6099999, faixa: "Anel 3 · acima de 20 km · setor 060", anel_id: "A3" },
];

describe("freteFetelyAnel", () => {
  it("margem negativa quando o custo estimado passa o preço ao cliente", () => {
    expect(margemAnel(20, 35)).toEqual({ valor: -15, negativa: true });
    expect(margemAnel(50, 50)).toEqual({ valor: 0, negativa: false });
  });
  it("formata CEP inteiro com zeros à esquerda", () => {
    expect(formatarCep(1100000)).toBe("01100-000");
    expect(formatarCep(1199999)).toBe("01199-999");
  });
  it("extrai o setor da faixa", () => {
    expect(setorDaFaixa("Anel 2 · 10 a 20 km · setor 042")).toBe("042");
  });
  it("filtra por anel e por CEP completo ou prefixo", () => {
    expect(filtrarSetores(setores, { anel: "A3", busca: "" }).map((s) => s.id)).toEqual(["s2"]);
    expect(filtrarSetores(setores, { anel: "", busca: "01150-123" }).map((s) => s.id)).toEqual(["s1"]);
    expect(filtrarSetores(setores, { anel: "", busca: "060" }).map((s) => s.id)).toEqual(["s2"]);
    expect(filtrarSetores(setores, { anel: "A1", busca: "06000000" })).toEqual([]);
  });
});
