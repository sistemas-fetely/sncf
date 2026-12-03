import { describe, it, expect } from "vitest";
import { calcularMargemPedido } from "./margemPedido";

const base = { receita_produto: 100, frete_cobrado: 20, icms: 10, cmv: 40, frete_real: 15, taxa_pagamento: 5, comissao: null };

describe("calcularMargemPedido", () => {
  it("soma todas as parcelas e fica completo", () => {
    const m = calcularMargemPedido(base);
    expect(m.margem).toBe(50);
    expect(m.margem_pct).toBeCloseTo(50 / 120);
    expect(m.margem_frete).toBe(5);
    expect(m.completo).toBe(true);
  });
  it("parcela nula não soma mas marca incompleto", () => {
    const m = calcularMargemPedido({ ...base, taxa_pagamento: null, frete_real: null });
    expect(m.margem).toBe(70);
    expect(m.completo).toBe(false);
    expect(m.faltando).toEqual(["frete_real", "taxa_pagamento"]);
    expect(m.margem_frete).toBeNull();
  });
  it("comissão só exigida quando se aplica", () => {
    expect(calcularMargemPedido({ ...base, comissao_aplica: true }).completo).toBe(false);
    expect(calcularMargemPedido({ ...base, comissao_aplica: true, comissao: 8 }).margem).toBe(42);
  });
  it("frete do marketplace não conta em dobro", () => {
    const so = calcularMargemPedido({ ...base, frete_real: null, frete_marketplace: 12 });
    expect(so.frete_real).toBe(12);
    expect(so.margem).toBe(53);
    const ambos = calcularMargemPedido({ ...base, frete_real: 15, frete_marketplace: 12 });
    expect(ambos.frete_real).toBe(15);
    expect(ambos.margem).toBe(50);
  });
});
