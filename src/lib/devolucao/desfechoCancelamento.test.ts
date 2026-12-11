import { describe, expect, it } from "vitest";
import { desfechoAoMudarContexto, faltaParaConfirmar, faltaParaPrevia, opcoesDesfechoSiteSp, OPCOES_DESFECHO_SITE_SP, podeLiberarCreditoAntesConferencia, podeSemRessarcimento, podeVerPreviaSiteSp } from "./desfechoCancelamento";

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

describe("CANCEL-BONIFICADO: Site SP com NF e nada pago", () => {
  it("só oferece sem ressarcimento e já seleciona", () => {
    expect(opcoesDesfechoSiteSp(true)).toEqual([{ value: "sem_ressarcimento", label: "Sem ressarcimento (nada pago)" }]);
    expect(opcoesDesfechoSiteSp(false)).toBe(OPCOES_DESFECHO_SITE_SP);
    for (const atual of ["", "reembolso", "haver", "nenhum"]) {
      expect(desfechoAoMudarContexto({ atual, b2bParcial: false, bloqueiaCredito: false, siteSpComNf: true, nadaPago: true })).toBe("sem_ressarcimento");
    }
  });
  it("libera a prévia só com sem ressarcimento quando nada pago", () => {
    expect(podeVerPreviaSiteSp(true, "sem_ressarcimento", true)).toBe(true);
    expect(podeVerPreviaSiteSp(true, "reembolso", true)).toBe(false);
    expect(podeVerPreviaSiteSp(true, "sem_ressarcimento", false)).toBe(false);
  });
  it("sem nada pago fora do Site SP com NF não muda o desfecho", () => {
    expect(desfechoAoMudarContexto({ atual: "troca", b2bParcial: false, bloqueiaCredito: false, siteSpComNf: false, nadaPago: true })).toBe("troca");
  });
});

describe("o que falta", () => {
  const ok = { motivoOk: true, parcialOk: true, esteiraOk: true, desfechoOk: true };
  it("prévia", () => {
    expect(faltaParaPrevia(ok)).toBeNull();
    expect(faltaParaPrevia({ ...ok, desfechoOk: false })).toBe("Escolha o desfecho");
    expect(faltaParaPrevia({ ...ok, motivoOk: false })).toBe("Informe o motivo (mínimo 5 caracteres)");
  });
  it("confirmar", () => {
    expect(faltaParaConfirmar({ temPrevia: true, podeExecutar: true, devolucaoAberta: false })).toBeNull();
    expect(faltaParaConfirmar({ temPrevia: false, podeExecutar: false, devolucaoAberta: false })).toBe("Veja o que vai acontecer antes de confirmar");
    expect(faltaParaConfirmar({ temPrevia: true, podeExecutar: false, devolucaoAberta: false })).toBe("Resolva as pendências da prévia");
  });
});

describe("botão Sem ressarcimento na gaveta", () => {
  it("aparece só sem desfecho, aberta e com nada pago", () => {
    expect(podeSemRessarcimento({ desfecho: "nenhum", status: "aguardando_retorno", nadaPago: true })).toBe(true);
    expect(podeSemRessarcimento({ desfecho: "nenhum", status: "aguardando_retorno", nadaPago: false })).toBe(false);
    expect(podeSemRessarcimento({ desfecho: "nenhum", status: "aguardando_retorno", nadaPago: undefined })).toBe(false);
    expect(podeSemRessarcimento({ desfecho: "haver", status: "aguardando_retorno", nadaPago: true })).toBe(false);
    expect(podeSemRessarcimento({ desfecho: "nenhum", status: "encerrada", nadaPago: true })).toBe(false);
  });
});
