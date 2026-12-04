import { describe, expect, it } from "vitest";
import { desfechoAoMudarContexto, OPCOES_DESFECHO_SITE_SP, podeLiberarCreditoAntesConferencia, podeVerPreviaSiteSp } from "./desfechoCancelamento";

describe("desfecho do Site SP com NF", () => {
  it("oferece somente crédito, reembolso e a definir", () => {
    expect(OPCOES_DESFECHO_SITE_SP).toEqual([
      { value: "haver", label: "Crédito para outro pedido (troca ou abatimento)" },
      { value: "reembolso", label: "Reembolso (PIX ou cartão)" },
      { value: "nenhum", label: "A definir" },
    ]);
  });

  it("preserva 'nenhum' no Site SP e limpa opção inexistente ao sair dele", () => {
    const base = { b2bParcial: false, bloqueiaCredito: false };
    expect(desfechoAoMudarContexto({ ...base, atual: "nenhum", siteSpComNf: true })).toBe("nenhum");
    expect(desfechoAoMudarContexto({ ...base, atual: "troca", siteSpComNf: true })).toBe("");
    expect(desfechoAoMudarContexto({ ...base, atual: "nenhum", siteSpComNf: false })).toBe("");
  });

  it("não pré-seleciona e exige escolha para a prévia", () => {
    expect(desfechoAoMudarContexto({ atual: "", b2bParcial: false, bloqueiaCredito: false, siteSpComNf: true })).toBe("");
    expect(podeVerPreviaSiteSp(true, "")).toBe(false);
    expect(podeVerPreviaSiteSp(true, "haver")).toBe(true);
    expect(podeVerPreviaSiteSp(false, "")).toBe(true);
  });

  it("mantém as regras atuais do B2B parcial", () => {
    expect(desfechoAoMudarContexto({ atual: "", b2bParcial: true, bloqueiaCredito: false, siteSpComNf: false })).toBe("nenhum");
    expect(desfechoAoMudarContexto({ atual: "haver", b2bParcial: true, bloqueiaCredito: true, siteSpComNf: false })).toBe("nenhum");
    expect(desfechoAoMudarContexto({ atual: "abater_divida", b2bParcial: true, bloqueiaCredito: true, siteSpComNf: false })).toBe("abater_divida");
  });
});

describe("liberação antecipada de crédito", () => {
  const elegivel = { canal: "site_sp", desfecho: "haver", haverId: null, status: "aguardando_retorno", admin: true };
  it("exige Site SP, haver, sem crédito, devolução aberta e administrador", () => {
    expect(podeLiberarCreditoAntesConferencia(elegivel)).toBe(true);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, admin: false })).toBe(false);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, canal: "b2c" })).toBe(false);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, desfecho: "reembolso" })).toBe(false);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, haverId: "haver-1" })).toBe(false);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, status: "encerrada" })).toBe(false);
    expect(podeLiberarCreditoAntesConferencia({ ...elegivel, status: "cancelada" })).toBe(false);
  });
});
