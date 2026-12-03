import { describe, expect, it } from "vitest";
import { ratearPorPeso } from "./rateioCorrida";

const soma = (v: number[]) => Math.round(v.reduce((a, b) => a + b, 0) * 100);

describe("ratearPorPeso", () => {
  it("divide proporcional ao valor do pedido e soma exato em centavos", () => {
    const r = ratearPorPeso(33.37, [120.5, 80]);
    expect(soma(r)).toBe(3337);
    expect(r).toEqual([20.06, 13.31]);
  });
  it("três partes iguais de R$ 10,00 fecham em 10,00", () => {
    expect(ratearPorPeso(10, [1, 1, 1])).toEqual([3.34, 3.33, 3.33]);
  });
  it("pesos zerados dividem em partes iguais", () => {
    const r = ratearPorPeso(25.01, [0, 0]);
    expect(soma(r)).toBe(2501);
  });
  it("um pedido só leva o valor inteiro", () => {
    expect(ratearPorPeso(41.9, [300])).toEqual([41.9]);
  });
});
