import { describe, expect, it } from "vitest";
import { alteracoesEnderecoXpm, enderecoXpmDaLinha } from "./b2c-endereco-xpm";

describe("correção do endereço XPM", () => {
  it("pré-preenche os sete campos do pedido", () => {
    expect(enderecoXpmDaLinha({ end_logradouro: "Rua A", end_numero: "10", end_complemento: "Casa", end_bairro: "Centro", end_cep: "01001-000", end_cidade: "São Paulo", end_uf: "SP" }))
      .toEqual({ logradouro: "Rua A", numero: "10", complemento: "Casa", bairro: "Centro", cep: "01001-000", cidade: "São Paulo", uf: "SP" });
  });
  it("envia somente os campos alterados, inclusive complemento esvaziado", () => {
    const antes = enderecoXpmDaLinha({ end_complemento: "Casa", end_bairro: "Centro" });
    expect(alteracoesEnderecoXpm(antes, { ...antes, complemento: "" })).toEqual({ complemento: "" });
    expect(alteracoesEnderecoXpm(antes, antes)).toEqual({});
  });
  it("não corta, limpa nem normaliza o texto antes da validação do banco", () => {
    const antes = enderecoXpmDaLinha({});
    expect(alteracoesEnderecoXpm(antes, { ...antes, complemento: "x".repeat(51), cep: "01.001-000", logradouro: " Rua A " }))
      .toEqual({ complemento: "x".repeat(51), cep: "01.001-000", logradouro: " Rua A " });
  });
});