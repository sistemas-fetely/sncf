import { describe, expect, it } from "vitest";
import { enderecoCompleto, enderecoParaGravar, modosTrocaEntrega, podeConfirmarTrocaEntrega, type ModoEntregaVD } from "./trocarEntregaVD";

const ret: ModoEntregaVD = { modo: "retirada", modal_codigo: "RETIRADA", nome: "Retirada", sem_despacho: true };
const ff: ModoEntregaVD = { modo: "frete_fetely", modal_codigo: "FRETE_FETELY", nome: "Frete Fetely", sem_despacho: false };
const end = { cep: "04506-001", logradouro: "Av. Santo Amaro", numero: "1386", cidade: "São Paulo", uf: "SP" };

describe("trocar entrega VD", () => {
  it("balcão nunca aparece como destino", () => {
    expect(modosTrocaEntrega([ret, ff, { ...ff, modo: "balcao" }]).map((m) => m.modo)).toEqual(["retirada", "frete_fetely"]);
  });
  it("endereço exige CEP de 8 dígitos, logradouro, cidade e UF", () => {
    expect(enderecoCompleto(end)).toBe(true);
    expect(enderecoCompleto({ ...end, cep: "0450" })).toBe(false);
    expect(enderecoCompleto({ ...end, uf: "" })).toBe(false);
  });
  it("motivo com menos de 5 caracteres não confirma", () => {
    expect(podeConfirmarTrocaEntrega({ modo: ff, modoAtual: "retirada", motivo: "abc", endereco: end, simulacaoOk: true })).toBe(false);
    expect(podeConfirmarTrocaEntrega({ modo: ff, modoAtual: "retirada", motivo: "cliente pediu", endereco: end, simulacaoOk: true })).toBe(true);
  });
  it("sem cotação válida do banco não confirma", () => {
    expect(podeConfirmarTrocaEntrega({ modo: ff, modoAtual: "retirada", motivo: "cliente pediu", endereco: end, simulacaoOk: false })).toBe(false);
  });
  it("retirada não exige endereço, mas não confirma para o mesmo modo", () => {
    expect(podeConfirmarTrocaEntrega({ modo: ret, modoAtual: "frete_fetely", motivo: "vai buscar", endereco: null, simulacaoOk: true })).toBe(true);
    expect(podeConfirmarTrocaEntrega({ modo: ret, modoAtual: "retirada", motivo: "vai buscar", endereco: null, simulacaoOk: true })).toBe(false);
  });
  it("endereço não editado fica nulo para o banco usar o cadastro", () => {
    expect(enderecoParaGravar(ff, end, false)).toBeNull();
    expect(enderecoParaGravar(ff, end, true)?.cep).toBe("04506001");
    expect(enderecoParaGravar(ret, end, true)).toBeNull();
  });
});
