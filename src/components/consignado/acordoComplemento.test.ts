import { describe, expect, it } from "vitest";
import { itensNfParceiro, titulosAceAbertos, type TituloAcordo } from "./acordoComplemento";

describe("abatimento retroativo", () => {
  const titulo = { titulo_id: "T1", pedido_id: "P1", parceiro_id: "parceiro", status: "aberto" } as TituloAcordo;
  const pedidos = [{ id: "P1", id_externo: "ACE-202611-002" }, { id: "P2", id_externo: "PED-2000" }];
  it("só oferece títulos abertos", () => {
    expect(titulosAceAbertos([titulo, { ...titulo, titulo_id: "T2", status: "conciliado" }], pedidos, "parceiro").map(t => t.titulo_id)).toEqual(["T1"]);
  });
  it("só oferece títulos do mesmo parceiro", () => {
    expect(titulosAceAbertos([{ ...titulo, parceiro_id: "outro" }], pedidos, "parceiro")).toEqual([]);
  });
  it("só oferece títulos cujo pedido começa por ACE-", () => {
    expect(titulosAceAbertos([titulo, { ...titulo, titulo_id: "T2", pedido_id: "P2" }], pedidos, "parceiro").map(t => t.titulo_id)).toEqual(["T1"]);
  });
  it("prévia mantém código do parceiro e EAN com zeros, sem resolver no front", () => {
    expect(itensNfParceiro([{ codigo: "12345", ean: "0631911283871", quantidade: 2, valor_total: 20 }])[0]).toEqual({ codigo: "12345", ean: "0631911283871", quantidade: 2, valor_total: 20 });
    expect(itensNfParceiro(null)).toEqual([]);
  });
});