import { describe, expect, it } from "vitest";
import { irmaosAtras, irmaosNaCaixa, irmaosProntosParaJunto, rotuloMesmaCliente, type GrupoIrmaos, type IrmaoExpedicao } from "./irmaosExpedicao";

const irmao = (p: Partial<IrmaoExpedicao>): IrmaoExpedicao => ({
  pedido_id: "x", id_externo: "SHP-2007", estagio: "em_separacao", etapa_mesa: "embalagem", cd_codigo: "SITE-SP", cd_escolhido: true, junto_com_guia_id: null, ...p,
});
const grupo = (irmaos: IrmaoExpedicao[]): GrupoIrmaos => ({ pedido_id: "g", chave_grupo: "c", qtd_irmaos: irmaos.length, irmaos, junto_com_guia_id: null, junto_com_guia_externo: null });

describe("irmãos de expedição", () => {
  it("rótulo usa o primeiro irmão e o rótulo da etapa", () => {
    const g = grupo([irmao({}), irmao({ id_externo: "SHP-2008", pedido_id: "y" })]);
    expect(rotuloMesmaCliente(g, new Map([["embalagem", "Embalagem"]]))).toBe("Mesma cliente: +2 (SHP-2007 · Embalagem)");
  });
  it("só irmão na Embalagem e fora de conjunto pode ir junto; os outros ficam como aviso", () => {
    const g = grupo([irmao({ pedido_id: "a" }), irmao({ pedido_id: "b", etapa_mesa: "conferencia" }), irmao({ pedido_id: "c", junto_com_guia_id: "z" })]);
    expect(irmaosProntosParaJunto(g).map((i) => i.pedido_id)).toEqual(["a"]);
    expect(irmaosAtras(g).map((i) => i.pedido_id)).toEqual(["b"]);
  });
  it("irmãos na caixa do guia", () => {
    const g = grupo([irmao({ pedido_id: "a", junto_com_guia_id: "g" }), irmao({ pedido_id: "b" })]);
    expect(irmaosNaCaixa(g, "g").map((i) => i.pedido_id)).toEqual(["a"]);
  });
});
