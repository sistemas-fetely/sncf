import { describe, expect, it } from "vitest";
import { argsTrocaCdVD, exigeTransportadoraVD, podeConfirmarTrocaCdVD } from "./trocarCdVD";

describe("Trocar CD da Venda Direta", () => {
  it.each(["retirada", "balcao"])("exige transportadora para %s", (modal) => {
    expect(exigeTransportadoraVD(modal)).toBe(true);
    expect(podeConfirmarTrocaCdVD("XPM-SC", "sai de SC", modal, "")).toBe(false);
    expect(podeConfirmarTrocaCdVD("XPM-SC", "sai de SC", modal, "braspress")).toBe(true);
  });
  it("não exige transportadora para outros modais", () => expect(podeConfirmarTrocaCdVD("XPM-SC", "abc", "sedex", "")).toBe(true));
  it("exige CD e três caracteres de motivo sem espaços", () => {
    expect(podeConfirmarTrocaCdVD("", "abc", "sedex", "")).toBe(false);
    expect(podeConfirmarTrocaCdVD("XPM-SC", " ab ", "sedex", "")).toBe(false);
    expect(podeConfirmarTrocaCdVD("XPM-SC", " abc ", "sedex", "")).toBe(true);
  });
  it("empacota transportadora e frete em p_parametros para a RPC comum", () => {
    expect(argsTrocaCdVD("pedido", "XPM-SC", " motivo ", "braspress")).toEqual({
      p_pedido_id: "pedido",
      p_centro_codigo: "XPM-SC",
      p_motivo: "motivo",
      p_parametros: { transportadora_id: "braspress", frete_tipo: null, frete_estimado: null, servico: null },
    });
    expect(argsTrocaCdVD("pedido", "XPM-SC", "motivo", "correios", { frete_tipo: "fetely", frete_estimado: 40, servico: "PAC" }).p_parametros).toEqual({
      transportadora_id: "correios", frete_tipo: "fetely", frete_estimado: 40, servico: "PAC",
    });
    expect(argsTrocaCdVD("pedido", "XPM-SC", "motivo", "").p_parametros.transportadora_id).toBeNull();
  });
});