import { describe, expect, it } from "vitest";
import { enderecoDoClone, itensDoClone, ordemTrocaBonificacao, pagamentoDoPedidoVD, valorItensBonificacao } from "./clonarPedidoVD";

describe("itensDoClone", () => {
  const cat = [
    { sku: "A", nome_completo: "Vela A", preco_varejo: 49.9, ativo: true },
    { sku: "B", nome_completo: "Vela B", preco_varejo: 0, ativo: true },
    { sku: "C", nome_completo: "Vela C", preco_varejo: 10, ativo: false },
  ];
  it("usa preço atual de varejo, não o da origem", () => {
    const r = itensDoClone([{ sku: "A", quantidade: 2, descricao: "x" }], cat);
    expect(r.itens).toEqual([{ sku: "A", nome: "Vela A", preco: 49.9, quantidade: 2 }]);
  });
  it("deixa de fora SKU sem cadastro, sem preço ou inativo e lista quais", () => {
    const r = itensDoClone([{ sku: "A", quantidade: 1 }, { sku: "B", quantidade: 1 }, { sku: "C", quantidade: 1 }, { sku: "Z", quantidade: 3 }], cat);
    expect(r.itens.map((i) => i.sku)).toEqual(["A"]);
    expect(r.foraDoCatalogo).toEqual(["B", "C", "Z"]);
  });
  it("soma SKU repetido", () => {
    expect(itensDoClone([{ sku: "A", quantidade: 1 }, { sku: "A", quantidade: 2 }], cat).itens[0].quantidade).toBe(3);
  });
});

describe("enderecoDoClone", () => {
  it("copia o endereço da origem com CEP", () => {
    expect(enderecoDoClone({ cep: "04530-090", logradouro: "Rua R", numero: "99", complemento: "51", bairro: "Itaim", cidade: "São Paulo", uf: "sp", modal: "SEDEX" }))
      .toEqual({ cep: "04530090", logradouro: "Rua R", numero: "99", complemento: "51", bairro: "Itaim", cidade: "São Paulo", uf: "SP" });
  });
  it("retirada sem CEP não traz endereço", () => {
    expect(enderecoDoClone({ modal: "retirada", local: "Site SP" })).toBeNull();
  });
});

describe("troca cobrado ↔ bonificação", () => {
  it("bonificação gravada continua bonificação no formulário", () => {
    expect(pagamentoDoPedidoVD("bonificacao")).toBe("bonificacao");
    expect(pagamentoDoPedidoVD("pix")).toBe("pix_safra");
  });
  it("cobrado → bonificação troca o meio antes de gravar", () => {
    expect(ordemTrocaBonificacao("pix_safra", "bonificacao")).toBe("trocar_depois_editar");
  });
  it("bonificação → cobrado grava antes e troca depois", () => {
    expect(ordemTrocaBonificacao("bonificacao", "cartao")).toBe("editar_depois_trocar");
  });
  it("troca só entre cobranças segue o fluxo atual", () => {
    expect(ordemTrocaBonificacao("pix_safra", "cartao")).toBeNull();
  });
  it("total da bonificação: varejo menos o desconto da natureza", () => {
    expect(valorItensBonificacao([{ preco: 49.9, quantidade: 2 }], 65)).toBe(34.94);
  });
});
