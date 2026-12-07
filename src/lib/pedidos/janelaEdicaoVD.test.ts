import { describe, expect, it } from "vitest";
import { avisoTotalVD, campoVD, meioParaGravarVD, MENSAGEM_D1_VD, type PermissoesEdicaoVD } from "./janelaEdicaoVD";

const perm = (o: Partial<PermissoesEdicaoVD>): PermissoesEdicaoVD => ({
  pedido_id: "p", id_externo: "VD-1", janela_aberta: true, motivo_bloqueio: null, situacao_pagamento: "aguardando",
  campos: { meio_pagamento: { pode: true, motivo: null, regra_valor: null, rotulo: "Meio de pagamento" } }, ...o,
});

describe("janela de edição VD (leitura do contrato do banco)", () => {
  it("pago com total igual não avisa; pago com total novo avisa D1", () => {
    const p = perm({ situacao_pagamento: "pago" });
    expect(avisoTotalVD(p, 100, 100)).toBeNull();
    expect(avisoTotalVD(p, 100, 120)).toBe(MENSAGEM_D1_VD);
  });
  it("aguardando e sem cobrança podem mudar o total", () => {
    expect(avisoTotalVD(perm({}), 100, 120)).toBeNull();
    expect(avisoTotalVD(perm({ situacao_pagamento: "sem_cobranca" }), 100, 80)).toBeNull();
  });
  it("meio travado (pago/bonificação) nunca vai para a gravação", () => {
    const travado = perm({ situacao_pagamento: "sem_cobranca", campos: { meio_pagamento: { pode: false, motivo: "x", regra_valor: null, rotulo: "Meio" } } });
    expect(meioParaGravarVD(travado, "pix_safra", "cartao")).toBeNull();
    expect(meioParaGravarVD(perm({}), "pix_safra", "cartao")).toBe("pix_safra");
    expect(meioParaGravarVD(perm({}), "cartao", "cartao")).toBeNull();
  });
  it("janela fechada (XPM) trava o campo com o motivo; campo ausente fica travado", () => {
    const fechada = perm({ janela_aberta: false, motivo_bloqueio: "Pedido já foi para a XPM.",
      campos: { cd: { pode: false, motivo: "Pedido já foi para a XPM.", regra_valor: null, rotulo: "CD" } } });
    expect(campoVD(fechada, "cd")).toEqual({ pode: false, motivo: "Pedido já foi para a XPM." });
    expect(campoVD(fechada, "itens")).toEqual({ pode: false, motivo: "Pedido já foi para a XPM." });
  });
});
