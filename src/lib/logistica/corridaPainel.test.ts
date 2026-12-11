import { describe, expect, it } from "vitest";
import { agregarVeiculos, aguardandoDemais, inicioPeriodo, resumoPeriodo, totaisEntregues, type EntregaCorrida, type MesCorrida } from "./corridaPainel";

const mes = (p: Partial<MesCorrida>): MesCorrida => ({ mes: "2026-11-01", corridas: 0, km_total: 0, custo_total: 0, pedidos: 0, cobrado: 0, pago_entregas: 0, margem_entregas: 0, custo_trocas: 0, custo_internas: 0, corridas_a_classificar: 0, custo_a_classificar: 0, resultado: 0, ...p });
const ent = (p: Partial<EntregaCorrida>): EntregaCorrida => ({ pedido_id: "x", id_externo: null, cliente: null, situacao: "entregue", saiu_em: null, entregue_em: null, corridas: 1, km: null, veiculo: null, referencias: null, cobrado: 0, pago_entrega: null, pago_troca: null, diferenca: null, ...p });

describe("corridaPainel", () => {
  it("período começa no 1º mês em SP", () => {
    expect(inicioPeriodo("3m", new Date("2026-12-11T02:00:00Z"))).toBe("2026-10-01");
    expect(inicioPeriodo("3m", new Date("2026-12-01T02:00:00Z"))).toBe("2026-09-01"); // ainda 30/11 em SP
    expect(inicioPeriodo("ano", new Date("2026-12-11T12:00:00Z"))).toBe("2026-01-01");
  });
  it("resumo soma meses e resultado = cobrado − custo total", () => {
    const r = resumoPeriodo([mes({ custo_total: 100, km_total: 50, pedidos: 2, cobrado: 60, pago_entregas: 80 }), mes({ custo_total: 50, km_total: 25, pedidos: 1, cobrado: 20, pago_entregas: 40 })]);
    expect(r.custoKm).toBe(2); expect(r.pagoMedio).toBe(40); expect(r.resultado).toBe(-70);
  });
  it("veículos só no período, R$/km agregado", () => {
    const v = agregarVeiculos([{ mes: "2026-10-01", veiculo: "Moto", corridas: 2, km_total: 10, custo_total: 30 }, { mes: "2026-11-01", veiculo: "Moto", corridas: 1, km_total: 5, custo_total: 15 }, { mes: "2026-01-01", veiculo: "Moto", corridas: 9, km_total: 9, custo_total: 9 }], "2026-10-01");
    expect(v).toEqual([{ veiculo: "Moto", corridas: 3, km: 15, custo: 45, porKm: 3 }]);
  });
  it("aguardando relatório vira alerta só após 2 dias", () => {
    const agora = new Date("2026-12-10T12:00:00Z").getTime();
    expect(aguardandoDemais(ent({ situacao: "aguardando_relatorio", saiu_em: "2026-12-09T12:00:00Z" }), agora)).toBe(false);
    expect(aguardandoDemais(ent({ situacao: "aguardando_relatorio", saiu_em: "2026-12-07T12:00:00Z" }), agora)).toBe(true);
    expect(aguardandoDemais(ent({ situacao: "em_entrega", saiu_em: "2026-12-01T12:00:00Z" }), agora)).toBe(false);
  });
  it("totais tratam nulos como zero", () => {
    expect(totaisEntregues([ent({ cobrado: 20, pago_entrega: 35, diferenca: -15 }), ent({ cobrado: 0, pago_troca: 10, diferenca: -10 })])).toEqual({ cobrado: 20, pago: 35, troca: 10, diferenca: -25 });
  });
});

describe("percentuais do período pelas somas", () => {
  it("bate com os meses reais de out-dez/2026", () => {
    const base = { corridas: 0, km_total: 0, custo_total: 0, pedidos: 0, margem_entregas: 0, custo_trocas: 0, custo_internas: 0, corridas_a_classificar: 0, custo_a_classificar: 0, resultado: 0 };
    const r = resumoPeriodo([
      { ...base, mes: "2026-10-01", cobrado: 9.94, pago_entregas: 103.64, venda: 931.87, recuperacao_pct: 9.6 },
      { ...base, mes: "2026-11-01", cobrado: 254.98, pago_entregas: 503.02, venda: 3173.45, recuperacao_pct: 50.7, corridas_a_classificar: 2, custo_a_classificar: 40 },
      { ...base, mes: "2026-12-01", cobrado: 89.41, pago_entregas: 136.24, venda: 1758.44, recuperacao_pct: 65.6 },
    ]);
    expect(r.venda).toBeCloseTo(5863.76, 2);
    expect(r.recuperacaoPct!.toFixed(1)).toBe("47.7");
    expect(r.freteSobreVendaPct!.toFixed(2)).toBe("12.67");
    expect(r.subsidioSobreVendaPct!.toFixed(2)).toBe("6.63");
    expect(r.aClassificar).toBe(2);
  });
  it("sem venda nem pago, percentuais nulos", () => {
    const r = resumoPeriodo([]);
    expect(r.recuperacaoPct).toBeNull();
    expect(r.freteSobreVendaPct).toBeNull();
  });
});
