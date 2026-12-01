import { describe, expect, it } from "vitest";
import { itensNfParceiro, lancamentoSemTitulo, podeAbaterLancamento, podeCancelarLancamento, tituloPodeAbaterComAcordo, titulosAceAbertos, validarQuitacaoAcordo, type TituloAcordo } from "./acordoComplemento";

describe("abatimento retroativo", () => {
  const titulo = { titulo_id: "T1", pedido_id: "P1", parceiro_id: "parceiro", status: "aberto" } as TituloAcordo;
  const pedidos = [{ id: "P1", id_externo: "ACE-202611-002" }, { id: "P2", id_externo: "PED-2000" }];
  it("só oferece títulos abertos", () => {
    expect(titulosAceAbertos([titulo, { ...titulo, titulo_id: "T2", status: "conciliado" }], pedidos, "parceiro").map(t => t.titulo_id)).toEqual(["T1"]);
  });
  it("só oferece títulos do mesmo parceiro", () => {
    expect(titulosAceAbertos([{ ...titulo, parceiro_id: "outro" }], pedidos, "parceiro")).toEqual([]);
  });
  it("só oferece títulos cujo pedido começa por ACE-", () => {
    expect(titulosAceAbertos([titulo, { ...titulo, titulo_id: "T2", pedido_id: "P2" }], pedidos, "parceiro").map(t => t.titulo_id)).toEqual(["T1"]);
  });
  it("prévia mantém código do parceiro e EAN com zeros, sem resolver no front", () => {
    expect(itensNfParceiro([{ codigo: "12345", ean: "0631911283871", quantidade: 2, valor_total: 20 }])[0]).toEqual({ codigo: "12345", ean: "0631911283871", quantidade: 2, valor_total: 20 });
    expect(itensNfParceiro(null)).toEqual([]);
  });
});

describe("abatimento direto com acordo", () => {
  it("oferece somente título aberto com saldo positivo", () => {
    expect(tituloPodeAbaterComAcordo({ status: "aberto", saldo_a_receber: 100 })).toBe(true);
    expect(tituloPodeAbaterComAcordo({ status: "conciliado", saldo_a_receber: 100 })).toBe(false);
    expect(tituloPodeAbaterComAcordo({ status: "aberto", saldo_a_receber: 0 })).toBe(false);
  });
  it("aceita valor até o saldo e o teto", () => {
    expect(validarQuitacaoAcordo(80, 100, 90)).toBeNull();
  });
  it("recusa valor zero ou negativo", () => {
    expect(validarQuitacaoAcordo(0, 100, 90)).toBe("Informe um valor maior que zero.");
    expect(validarQuitacaoAcordo(-1, 100, 90)).toBe("Informe um valor maior que zero.");
  });
  it("recusa valor acima do saldo do título", () => {
    expect(validarQuitacaoAcordo(100.01, 100, 90)).toBe("O valor não pode ser maior que o saldo do título.");
  });
  it("recusa valor acima do teto disponível", () => {
    expect(validarQuitacaoAcordo(90.01, 100, 90)).toBe("O valor não pode ser maior que o teto disponível do acordo.");
  });
  it("somente dinheiro lançado pode abater título pelo caminho retroativo", () => {
    expect(podeAbaterLancamento({ tipo: "dinheiro", status: "lancado" })).toBe(true);
    expect(podeAbaterLancamento({ tipo: "produto", status: "lancado" })).toBe(false);
    expect(podeAbaterLancamento({ tipo: "produto", status: "efetivado" })).toBe(false);
  });
  it("produto efetivado não pode ser cancelado enquanto não há estorno de estoque", () => {
    expect(podeCancelarLancamento({ status: "efetivado" })).toBe(false);
    expect(podeCancelarLancamento({ status: "lancado" })).toBe(true);
  });
  it("produto efetivado fica sem título mesmo se houver vínculo histórico", () => {
    expect(lancamentoSemTitulo({ tipo: "produto", status: "efetivado" })).toBe(true);
    expect(lancamentoSemTitulo({ tipo: "dinheiro", status: "abatido" })).toBe(false);
  });
});