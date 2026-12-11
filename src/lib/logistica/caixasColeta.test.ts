import { describe, expect, it } from "vitest";
import { caixasColeta, rotuloMesmaCaixa } from "./caixasColeta";
import type { GrupoIrmaos, IrmaoExpedicao } from "@/lib/pedidos/irmaosExpedicao";

const irm = (pedido_id: string, id_externo: string, guia: string | null): IrmaoExpedicao =>
  ({ pedido_id, id_externo, estagio: null, etapa_mesa: "despacho", cd_codigo: null, cd_escolhido: true, junto_com_guia_id: guia });
const grupo = (pedido_id: string, irmaos: IrmaoExpedicao[], guia: string | null = null): GrupoIrmaos =>
  ({ pedido_id, chave_grupo: "k", qtd_irmaos: irmaos.length, irmaos, junto_com_guia_id: guia, junto_com_guia_externo: null });
const peds = [{ id: "g" }, { id: "a" }, { id: "b" }, { id: "x" }];

describe("caixasColeta", () => {
  const mapa = new Map([
    ["g", grupo("g", [irm("a", "SHP-2006", "g"), irm("b", "SHP-2007", "g")])],
    ["a", grupo("a", [irm("g", "SHP-2008", null)], "g")],
    ["b", grupo("b", [irm("g", "SHP-2008", null)], "g")],
  ]);
  it("irmão some e contagem = caixas", () => {
    const r = caixasColeta(peds, mapa);
    expect(r.caixas.map((p) => p.id)).toEqual(["g", "x"]);
  });
  it("guia lista os irmãos", () => {
    expect(rotuloMesmaCaixa(caixasColeta(peds, mapa).juntos.get("g")!)).toBe("+ SHP-2006, SHP-2007 na mesma caixa");
    expect(rotuloMesmaCaixa(caixasColeta(peds, mapa).juntos.get("x")!)).toBe("");
  });
  it("conjunto desfeito volta a ser caixa própria", () => {
    const desfeito = new Map([["g", grupo("g", [irm("a", "SHP-2006", null)])], ["a", grupo("a", [irm("g", "SHP-2008", null)])]]);
    const r = caixasColeta(peds, desfeito);
    expect(r.caixas).toHaveLength(4);
    expect(r.juntos.get("g")).toEqual([]);
  });
});
