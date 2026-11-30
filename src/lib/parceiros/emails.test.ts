import { describe, expect, it } from "vitest";
import { emailsParceiro } from "./emails";

describe("e-mails do parceiro", () => {
  it("permite os três campos vazios", () => {
    expect(emailsParceiro("", " ", "")).toEqual({ email: null, email_comercial: null, email_cobranca: null });
  });
  it("preserva separadamente os três destinos ao gravar", () => {
    expect(emailsParceiro(" contato@parceiro.com.br ", "pedidos@parceiro.com.br", "financeiro@parceiro.com.br")).toEqual({ email: "contato@parceiro.com.br", email_comercial: "pedidos@parceiro.com.br", email_cobranca: "financeiro@parceiro.com.br" });
  });
  it.each([0, 1, 2])("recusa formato inválido no campo %i", (i) => {
    const valores: [string, string, string] = ["", "", ""];
    valores[i] = "sem-arroba";
    expect(() => emailsParceiro(...valores)).toThrow("informe um e-mail válido");
  });
});