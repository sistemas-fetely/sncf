import { describe, expect, it } from "vitest";
import { saldosAcumulados, totaisLancamentosPorAcordo, abatimentoPrevisto, conferirRespostaAcordo, lerListaConsignado, totaisExtrato, validarItensAcordo, valorProdutos, valoresAcertoAcordo, type AcordoSaldo, type ExtratoConsignado } from "./acordos";

describe("acordos do consignado", () => {
  it("soma a abater somente dos acordos ativos", () => {
    const acordos = [{ status: "ativo", a_abater: 120.45 }, { status: "ativo", a_abater: 30.1 }, { status: "encerrado", a_abater: 500 }, { status: "cancelado", a_abater: 200 }] as AcordoSaldo[];
    expect(abatimentoPrevisto(acordos)).toBe(150.55);
  });
  it("a pagar previsto é venda menos acordos, sem zerar diferenças negativas", () => {
    expect(valoresAcertoAcordo(1000, 150.55)).toEqual({ abatimento: 150.55, aPagar: 849.45 });
    expect(valoresAcertoAcordo(100, 150)).toEqual({ abatimento: 150, aPagar: -50 });
  });
  it("a pagar confirmado usa o abatimento gravado no acerto", () => {
    expect(valoresAcertoAcordo(1378.33, 200)).toEqual({ abatimento: 200, aPagar: 1178.33 });
  });
  it("produto calcula a soma das linhas com preços de quatro casas", () => {
    expect(valorProdutos([{ sku: "A", quantidade: 3, valor_unitario: 1.2345 }, { sku: "B", quantidade: 2, valor_unitario: 4.5678 }])).toBe(12.84);
  });
  it("produto exige SKU e quantidade positiva em cada linha", () => {
    expect(() => validarItensAcordo([{ sku: "", quantidade: 1, valor_unitario: 10 }])).toThrow();
    expect(() => validarItensAcordo([{ sku: "A", quantidade: 0, valor_unitario: 10 }])).toThrow();
    expect(() => validarItensAcordo([{ sku: "A", quantidade: 2, valor_unitario: -1 }])).toThrow();
  });
  it("extrato soma mercadoria e a receber assinados e exposição é a soma", () => {
    const linhas = [{ mercadoria: 1000, a_receber: 0 }, { mercadoria: -200, a_receber: 200 }, { mercadoria: -50, a_receber: 0 }, { mercadoria: 0, a_receber: -30 }, { mercadoria: 0, a_receber: -70 }] as ExtratoConsignado[];
    expect(totaisExtrato(linhas)).toEqual({ mercadoria: 750, aReceber: 100, exposicao: 850 });
  });
  it("falha não vira sucesso", () => {
    expect(() => conferirRespostaAcordo({ ok: false, erro: "Teto excedido" })).toThrow("Teto excedido");
    expect(() => conferirRespostaAcordo(null)).toThrow();
  });
  it("lê além da primeira janela para não truncar totais", async () => {
    const registros = Array.from({ length: 502 }, (_, id) => ({ id }));
    const resultado = await lerListaConsignado((inicio, fim) => Promise.resolve({ data: registros.slice(inicio, fim + 1), error: null }));
    expect(resultado).toHaveLength(502);
    expect(resultado[501]).toEqual({ id: 501 });
  });
  it("acumula saldos do mais antigo ao mais novo mantendo o mais novo no topo", () => {
    const l = (data: string, mercadoria: number, a_receber: number) => ({ data, tipo: "x", documento: null, descricao: null, ref_id: data, mercadoria, a_receber });
    const r = saldosAcumulados([l("03", -50, 50), l("02", 0, -20), l("01", 100, 0)]);
    expect(r.map(x => [x.data, x.saldo_mercadoria, x.saldo_a_receber])).toEqual([["03", 50, 30], ["02", 100, -20], ["01", 100, 0]]);
  });
  it("totaliza lançamentos por acordo sem os cancelados", () => {
    expect(totaisLancamentosPorAcordo([{ acordo_id: "a", valor: 10, status: "lancado" }, { acordo_id: "a", valor: 5, status: "cancelado" }, { acordo_id: "b", valor: 2.5, status: "efetivado" }])).toEqual({ a: 10, b: 2.5 });
  });
});
