import { describe, expect, it } from "vitest";
import { avisosPosDescidaTrocaCd, ehTrocaCdEmAndamento, formatarPrazoTrocaCd, mensagemResultadoTrocaCd, prazoTrocaCdUrgente } from "./trocaCd";

describe("troca de CD depois da descida", () => {
  it("monta os avisos de Bling, NF e XPM antes de confirmar", () => {
    expect(avisosPosDescidaTrocaCd({
      desceu: true,
      bling_pedido_numero: "12345",
      nf_numero: "000258",
      nf_prazo_cancelamento: "2026-12-08T15:00:00Z",
      xpm: true,
    })).toEqual([
      "O pedido Bling nº 12345 será cancelado",
      "A NF 000258 precisa ser cancelada no Bling até 08/12 12:00",
      "O pedido precisa ser cancelado na XPM",
    ]);
  });

  it("não mostra avisos antes da descida", () => {
    expect(avisosPosDescidaTrocaCd({ desceu: false, bling_pedido_numero: "1", nf_numero: "2", nf_prazo_cancelamento: null, xpm: true })).toEqual([]);
  });

  it("marca como urgente menos de três horas, inclusive prazo vencido", () => {
    const agora = new Date("2026-12-08T12:00:00Z").getTime();
    expect(prazoTrocaCdUrgente("2026-12-08T14:59:59Z", agora)).toBe(true);
    expect(prazoTrocaCdUrgente("2026-12-08T11:00:00Z", agora)).toBe(true);
    expect(prazoTrocaCdUrgente("2026-12-08T15:00:00Z", agora)).toBe(false);
    expect(prazoTrocaCdUrgente(null, agora)).toBe(false);
  });

  it("formata o prazo em Brasília e não inventa data inválida", () => {
    expect(formatarPrazoTrocaCd("2026-12-08T03:30:00Z")).toBe("08/12 00:30");
    expect(formatarPrazoTrocaCd("data inválida")).toBe("prazo não informado");
  });

  it("usa os dois resultados previstos pela RPC", () => {
    expect(mensagemResultadoTrocaCd({ status: "em_andamento" })).toBe("Troca iniciada — faltam pendências");
    expect(mensagemResultadoTrocaCd({ status: "concluida", para: "XPM-SC" })).toBe("Troca concluída: pedido vai descer em XPM-SC");
    expect(mensagemResultadoTrocaCd({ status: "desconhecido" })).toBeNull();
  });

  it("reconhece somente a pausa da troca de CD", () => {
    expect(ehTrocaCdEmAndamento("pausa", "Troca de CD em andamento: SITE-SP → XPM-SC")).toBe(true);
    expect(ehTrocaCdEmAndamento("aviso", "Troca de CD em andamento")).toBe(false);
    expect(ehTrocaCdEmAndamento("pausa", "Outra pausa")).toBe(false);
  });
});
