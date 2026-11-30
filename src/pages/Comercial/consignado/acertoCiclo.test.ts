import { describe, expect, it } from "vitest";
import { selecionarAcertoDoCiclo } from "./acertoCiclo";
describe("acerto único do ciclo", () => {
  it("rascunho mantém o editor e tem prioridade", () => {
    expect(selecionarAcertoDoCiclo([{ id: "confirmado", status: "confirmado", nf_id: null }, { id: "editor", status: "rascunho", nf_id: null }])?.id).toBe("editor");
  });
  it("confirmado sem NF permanece vivo", () => {
    expect(selecionarAcertoDoCiclo([{ id: "emitir", status: "confirmado", nf_id: null }])?.id).toBe("emitir");
  });
  it("confirmado com NF sai do card sem sair da lista", () => {
    const lista = [{ id: "historico", status: "confirmado", nf_id: "nf" }];
    expect(selecionarAcertoDoCiclo(lista)).toBeNull();
    expect(lista).toHaveLength(1);
  });
  it("não reabre cancelado ou liquidado", () => {
    expect(selecionarAcertoDoCiclo([{ id: "x", status: "cancelado", nf_id: null }, { id: "y", status: "liquidado", nf_id: null }])).toBeNull();
  });
});