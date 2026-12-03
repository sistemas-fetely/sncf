import { describe, expect, it, vi } from "vitest";
import { aplicarCreditosFIFO, concluirCreditoVD, podeUsarCreditoVD, resumoCreditoVD, type CreditoAplicadoVD } from "./creditoVD";

const pedido = { situacao: "aguardando_pagamento", cancelado_em: null, pagamento_confirmado_em: null };
describe("Usar crédito na Venda Direta", () => {
  it("permite apenas aguardando pagamento", () => {
    expect(podeUsarCreditoVD(pedido, 334.96)).toBe(true);
    expect(podeUsarCreditoVD({ ...pedido, situacao: "descendo_bling" }, 334.96)).toBe(false);
  });
  it("recusa pedido cancelado", () => expect(podeUsarCreditoVD({ ...pedido, cancelado_em: "2026-12-03" }, 334.96)).toBe(false));
  it("recusa pagamento confirmado", () => expect(podeUsarCreditoVD({ ...pedido, pagamento_confirmado_em: "2026-12-03" }, 334.96)).toBe(false));
  it("exige saldo positivo", () => {
    expect(podeUsarCreditoVD(pedido, 0)).toBe(false);
    expect(podeUsarCreditoVD(pedido, -1)).toBe(false);
  });
  it("VD-0177: 334,96 de crédito para 358,72 deixa 23,76", () => {
    expect(resumoCreditoVD(358.72, 0, 334.96)).toEqual({ restante: 358.72, falta: 23.76, sobra: 0, caso: "falta" });
  });
  it("considera crédito já aplicado no restante", () => {
    expect(resumoCreditoVD(358.72, 334.96, 23.76)).toEqual({ restante: 23.76, falta: 0, sobra: 0, caso: "cobre" });
  });
  it("mostra sobra sem cobrar diferença", () => expect(resumoCreditoVD(358.72, 0, 400)).toEqual({ restante: 358.72, falta: 0, sobra: 41.28, caso: "sobra" }));
  it("aplica um por vez em FIFO e para quando cobrir", async () => {
    const aplicar = vi.fn()
      .mockResolvedValueOnce({ ok: true, caso: "diferenca_a_cobrar", valor_aplicado: 334.96, diferenca: 23.76 })
      .mockResolvedValueOnce({ ok: true, caso: "haver_cobre_pedido", valor_aplicado: 23.76, diferenca: 0 });
    const r = await aplicarCreditosFIFO([
      { id: "novo", saldo: 50, created_at: "2026-12-03" },
      { id: "antigo", saldo: 334.96, created_at: "2026-12-01" },
      { id: "futuro", saldo: 100, created_at: "2026-12-04" },
    ], aplicar);
    expect(aplicar.mock.calls).toEqual([["antigo"], ["novo"]]);
    expect(r.totalAplicado).toBe(358.72);
    expect(r.caso).toBe("haver_cobre_pedido");
  });
  it("preserva a diferença retornada pelo banco", async () => {
    const r = await aplicarCreditosFIFO([{ id: "haver", saldo: 334.96, created_at: "2026-12-01" }], async () => ({
      ok: true, caso: "diferenca_a_cobrar", valor_aplicado: 334.96, diferenca: 23.76,
    }));
    expect(r.totalAplicado).toBe(334.96);
    expect(r.diferenca).toBe(23.76);
  });
  it("falha sem engolir erro nem tentar os créditos seguintes", async () => {
    const erro = { message: "Haver pertence a outro cliente", code: "22023" };
    const aplicar = vi.fn().mockRejectedValue(erro);
    await expect(aplicarCreditosFIFO([
      { id: "primeiro", saldo: 10, created_at: "2026-12-01" },
      { id: "segundo", saldo: 10, created_at: "2026-12-02" },
    ], aplicar)).rejects.toBe(erro);
    expect(aplicar).toHaveBeenCalledTimes(1);
  });
  it("remonta o pagamento após aplicação com diferença", async () => {
    const aplicado: CreditoAplicadoVD = { ok: true, caso: "diferenca_a_cobrar", valor_aplicado: 334.96, totalAplicado: 334.96, diferenca: 23.76 };
    const chamadas: string[] = [];
    const r = await concluirCreditoVD(null, async () => { chamadas.push("aplicar"); return aplicado; },
      () => { chamadas.push("registrar"); }, async () => { chamadas.push("remontar"); return { valor: 23.76 }; });
    expect(chamadas).toEqual(["aplicar", "registrar", "remontar"]);
    expect(r.pagamento).toEqual({ valor: 23.76 });
  });
  it("cobertura integral não remonta pagamento", async () => {
    const aplicado: CreditoAplicadoVD = { ok: true, caso: "haver_cobre_pedido", valor_aplicado: 358.72, totalAplicado: 358.72, diferenca: 0 };
    const remontar = vi.fn();
    const r = await concluirCreditoVD(null, async () => aplicado, () => {}, remontar);
    expect(remontar).not.toHaveBeenCalled();
    expect(r.pagamento).toBeNull();
  });
  it("falha na remontagem preserva aplicação e repetir não reaplica crédito", async () => {
    const aplicado: CreditoAplicadoVD = { ok: true, caso: "diferenca_a_cobrar", valor_aplicado: 334.96, totalAplicado: 334.96, diferenca: 23.76 };
    const aplicar = vi.fn().mockResolvedValue(aplicado);
    const registrar = vi.fn();
    const remontar = vi.fn().mockRejectedValueOnce(new Error("Sem permissão para remontar pagamento."))
      .mockResolvedValueOnce({ valor: 23.76 });
    await expect(concluirCreditoVD(null, aplicar, registrar, remontar)).rejects.toThrow("Sem permissão para remontar pagamento.");
    expect(registrar).toHaveBeenCalledWith(aplicado);
    const r = await concluirCreditoVD(aplicado, aplicar, registrar, remontar);
    expect(aplicar).toHaveBeenCalledTimes(1);
    expect(remontar).toHaveBeenCalledTimes(2);
    expect(r.pagamento).toEqual({ valor: 23.76 });
  });
});