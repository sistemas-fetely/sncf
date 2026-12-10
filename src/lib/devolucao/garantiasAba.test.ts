import { describe, expect, it } from "vitest";
import { filtrarGarantias, passosDasGarantias } from "./garantiasAba";

const l = (o: Partial<Parameters<typeof filtrarGarantias>[0][number]>) => ({
  status: "aberto", origem_id_externo: "SHP-1859", reposicao_id_externo: "VD-0239", cliente_nome: "Paula", passo_atual: null, desfecho: null, ...o,
});
const base = { situacao: "abertos" as const, busca: "", passo: "", desfecho: "" };

describe("filtrarGarantias", () => {
  const linhas = [
    l({ passo_atual: "Contestar a entrega · Acompanhar a entrega" }),
    l({ status: "encerrado", origem_id_externo: "SHP-1", reposicao_id_externo: "VD-1", cliente_nome: "Ana", desfecho: "extravio_negado" }),
  ];
  it("padrão mostra só abertos; encerrados e todos", () => {
    expect(filtrarGarantias(linhas, base)).toHaveLength(1);
    expect(filtrarGarantias(linhas, { ...base, situacao: "encerrados" })[0].cliente_nome).toBe("Ana");
    expect(filtrarGarantias(linhas, { ...base, situacao: "todos" })).toHaveLength(2);
  });
  it("busca por pedido ou cliente, passo e desfecho", () => {
    expect(filtrarGarantias(linhas, { ...base, situacao: "todos", busca: "vd-1" })).toHaveLength(1);
    expect(filtrarGarantias(linhas, { ...base, busca: "paula" })).toHaveLength(1);
    expect(filtrarGarantias(linhas, { ...base, passo: "Acompanhar a entrega" })).toHaveLength(1);
    expect(filtrarGarantias(linhas, { ...base, situacao: "todos", desfecho: "extravio_negado" })).toHaveLength(1);
  });
  it("lista os passos separados", () => {
    expect(passosDasGarantias(linhas)).toEqual(["Acompanhar a entrega", "Contestar a entrega"]);
  });
});
