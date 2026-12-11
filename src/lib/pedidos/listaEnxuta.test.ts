import { describe, expect, it } from "vitest";
import { linhaSituacao, lerVisaoLista, naVisao, ehEstagioHistorico } from "./listaEnxuta";

describe("linhaSituacao", () => {
  it("some quando a próxima ação repete o estágio", () => {
    expect(linhaSituacao("No Bling – a faturar", "No Bling — aguardando faturamento")).toBeNull();
    expect(linhaSituacao("Faturado", "Faturado")).toBeNull();
    expect(linhaSituacao("Em separação", "")).toBeNull();
  });
  it("aparece quando diz algo que o chip não diz", () => {
    expect(linhaSituacao("Pré-separação", "Aguardando XPM iniciar separação")).toBe("Aguardando XPM iniciar separação");
    expect(linhaSituacao("Recebido", "Escolha o CD para liberar a descida")).toBe("Escolha o CD para liberar a descida");
  });
});

describe("visão padrão Em andamento", () => {
  it("abre em andamento e só aceita historico explícito", () => {
    expect(lerVisaoLista(null)).toBe("andamento");
    expect(lerVisaoLista("")).toBe("andamento");
    expect(lerVisaoLista("qualquer")).toBe("andamento");
    expect(lerVisaoLista("historico")).toBe("historico");
  });
  it("em andamento esconde entregue, encerrado e cancelado; histórico mostra só eles", () => {
    for (const e of ["entregue", "encerrado", "cancelado"]) {
      expect(naVisao("andamento", ehEstagioHistorico(e))).toBe(false);
      expect(naVisao("historico", ehEstagioHistorico(e))).toBe(true);
    }
    expect(naVisao("andamento", ehEstagioHistorico("faturado"))).toBe(true);
    expect(naVisao("historico", ehEstagioHistorico("faturado"))).toBe(false);
  });
  it("busca livre e estágio escolhido passam por cima da visão", () => {
    expect(naVisao("andamento", true, { busca: true })).toBe(true);
    expect(naVisao("andamento", true, { estagioEscolhido: true })).toBe(true);
  });
});
