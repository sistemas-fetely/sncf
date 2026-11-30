import { describe, expect, it } from "vitest";
import { extratoComissaoPago, tituloComissaoPago } from "./pagamento";

describe("pagamento de comissão", () => {
  it("conciliado sem data explícita já é pago", () => {
    expect(extratoComissaoPago({ cpr_status: "conciliado", pago_em: null })).toBe(true);
  });
  it("preserva pago e não considera aberto liquidado", () => {
    expect(tituloComissaoPago("pago")).toBe(true);
    expect(tituloComissaoPago("aberto")).toBe(false);
    expect(extratoComissaoPago({ cpr_status: "aberto", pago_em: null })).toBe(false);
  });
  it("usa a etapa do ciclo e o indicador autenticado do portal sem exigir data", () => {
    expect(extratoComissaoPago({ etapa: "6_pago", pago_em: null })).toBe(true);
    expect(extratoComissaoPago({ pago: true, pago_em: null })).toBe(true);
    expect(extratoComissaoPago({ pago: false, pago_em: null })).toBe(false);
  });
});