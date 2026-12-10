import { describe, expect, it } from "vitest";
import { lerFinalidadeClone, motivosDaFinalidade, pagamentoInicialDaFinalidade, pagamentoTravadoEmBonificacao } from "./finalidadeClone";

const M = [
  { codigo: "brinde", nome: "Brinde", cobravel_de_terceiro: false, responsavel_tipo: "interno" },
  { codigo: "amostra", nome: "Amostra", cobravel_de_terceiro: false, responsavel_tipo: "interno" },
  { codigo: "extravio_transporte", nome: "Extravio", cobravel_de_terceiro: true, responsavel_tipo: "transportadora" },
  { codigo: "erro_expedicao", nome: "Erro expedição", cobravel_de_terceiro: true, responsavel_tipo: "operador_logistico" },
];

describe("finalidade do clone", () => {
  it("reposição em garantia só aceita motivos de prejuízo e trava em bonificação", () => {
    expect(motivosDaFinalidade("reposicao_garantia", M).map((m) => m.codigo)).toEqual(["extravio_transporte", "erro_expedicao"]);
    expect(pagamentoTravadoEmBonificacao("reposicao_garantia")).toBe(true);
    expect(pagamentoInicialDaFinalidade("reposicao_garantia")).toBe("bonificacao");
  });
  it("outra bonificação só motivos internos, pré-seleciona sem travar", () => {
    expect(motivosDaFinalidade("bonificacao", M).map((m) => m.codigo)).toEqual(["brinde", "amostra"]);
    expect(pagamentoTravadoEmBonificacao("bonificacao")).toBe(false);
    expect(pagamentoInicialDaFinalidade("bonificacao")).toBe("bonificacao");
  });
  it("pedido novo cobrado deixa pagamento livre", () => {
    expect(pagamentoInicialDaFinalidade("nova_venda")).toBeNull();
    expect(motivosDaFinalidade("nova_venda", M)).toHaveLength(4);
    expect(lerFinalidadeClone("xyz")).toBeNull();
  });
});
