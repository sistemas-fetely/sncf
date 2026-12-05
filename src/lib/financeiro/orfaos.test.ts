import { expect, it } from "vitest";
import { motivoOrfaoValido, filtrarOrfaos, padraoOrfaoValido, sugerirPadraoOrfao } from "./orfaos";
import type { OrfaoEntrada } from "@/hooks/financeiro/useConciliacaoOrfaos";

it("exige classe e motivo de pelo menos cinco caracteres após trim", () => {
  expect(motivoOrfaoValido("aporte", " 1234 ")).toBe(false);
  expect(motivoOrfaoValido("aporte", " 12345 ")).toBe(true);
  expect(motivoOrfaoValido("", "12345")).toBe(false);
});

const linhas = [{ movimentacao_id: "a", contraparte_nome: "José", contraparte_documento: "12345678901", valor: 1234.56, conta: "Safra" }, { movimentacao_id: "b", contraparte_nome: "Maria", valor: 0, conta: "Itaú" }] as OrfaoEntrada[];
it("busca nome sem distinção de caixa, documento formatado e valor BRL", () => {
  for (const termo of ["JOSÉ", "123.456.789-01", "1.234,56", "R$ 1.234,56"]) {
    expect(filtrarOrfaos(linhas, termo, "todas").map(o => o.movimentacao_id)).toEqual(["a"]);
  }
  expect(filtrarOrfaos(linhas, "", "Itaú").map(o => o.movimentacao_id)).toEqual(["b"]);
  expect(filtrarOrfaos(linhas, "JOSÉ", "Itaú")).toEqual([]);
});

it("texto da regra exige seis caracteres após trim", () => {
  expect(padraoOrfaoValido(" ABCDE ")).toBe(false);
  expect(padraoOrfaoValido(" ABCDEF ")).toBe(true);
});
it("texto da regra exige pelo menos quatro letras", () => {
  expect(padraoOrfaoValido("ABC123")).toBe(false);
  expect(padraoOrfaoValido("ABCD12")).toBe(true);
  expect(padraoOrfaoValido("APLICAÇÃO")).toBe(true);
});
it("sugestão remove datas, números e CPF/CNPJ sem alterar as palavras", () => {
  expect(sugerirPadraoOrfao("resgate compromissada 03/12/2026 123.456.789-01 12.345.678/0001-90 981234"))
    .toBe("RESGATE COMPROMISSADA");
  expect(sugerirPadraoOrfao(null)).toBe("");
});
it("venda Safrapay só fica pronta com exatamente um candidato", async () => {
  const { separarVendasSafrapay } = await import("./orfaos");
  const r = separarVendasSafrapay([{ n_candidatos: 0 }, { n_candidatos: 1 }, { n_candidatos: 2 }]);
  expect(r.prontas).toEqual([{ n_candidatos: 1 }]);
  expect(r.identificar).toEqual([{ n_candidatos: 0 }, { n_candidatos: 2 }]);
});
