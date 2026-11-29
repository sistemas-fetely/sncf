import { describe, expect, it } from "vitest";
import { dataApi, dataPostagem, erroHoraLimite, eventoRecusado, lerDataMaxima, precoClienteCorreios, relogioSP, servicosDaOrigem, somarDiasUteis, type ServicoCorreios } from "./correiosEntrega";
import { opcoesCorreiosVd } from "./opcoesCorreiosVd";

const servicos: ServicoCorreios[] = [
  { servico: "SEDEX HOJE", codigo_servico: "03204", rotulo: "SEDEX Hoje", modo: "sedex_hoje", expresso: true, hora_limite: "11:00:00", ordem: 1 },
  { servico: "SEDEX 10", codigo_servico: "03158", rotulo: "SEDEX 10", modo: "sedex10", expresso: true, hora_limite: null, ordem: 2 },
  { servico: "SEDEX 12", codigo_servico: "03140", rotulo: "SEDEX 12", modo: "sedex12", expresso: true, hora_limite: null, ordem: 3 },
  { servico: "SEDEX", codigo_servico: "03220", rotulo: "SEDEX", modo: "sedex", expresso: false, hora_limite: null, ordem: 10 },
  { servico: "PAC", codigo_servico: "03298", rotulo: "PAC", modo: "pac", expresso: false, hora_limite: null, ordem: 20 },
];
const p = { acrescimo_pct: 10, acrescimo_rs: 5, gratis_no_mais_barato: true };
describe("Correios Expresso: horários e postagem SP", () => {
  it("usa São Paulo mesmo na virada do dia UTC", () => {
    expect(relogioSP(new Date("2026-12-01T01:00:00Z"))).toEqual({ data: "2026-11-30", hora: "22:00:00" });
  });
  it("Hoje disponível até 10:59:59 e bloqueado às 11:00 SP", () => {
    expect(erroHoraLimite("11:00:00", new Date("2026-11-30T13:59:59Z"))).toBeNull();
    expect(erroHoraLimite("11:00:00", new Date("2026-11-30T14:00:00Z"))).not.toBeNull();
  });
  it("o limite vem da dimensão, não do nome do serviço", () => {
    expect(erroHoraLimite("12:30:00", new Date("2026-11-30T15:29:59Z"))).toBeNull();
    expect(erroHoraLimite("12:30:00", new Date("2026-11-30T15:30:00Z"))).not.toBeNull();
  });
  it("dia útil antes de 11:00 posta no mesmo dia", () => {
    expect(dataPostagem("11:00:00", new Date("2026-11-30T13:59:59Z"))).toBe("2026-11-30");
  });
  it("no corte posta no próximo dia útil", () => {
    expect(dataPostagem("11:00:00", new Date("2026-11-30T14:00:00Z"))).toBe("2026-12-01");
  });
  it("sexta após o corte pula sábado e domingo", () => {
    expect(dataPostagem("11:00:00", new Date("2026-12-04T14:00:00Z"))).toBe("2026-12-07");
  });
  it("domingo antes do corte posta segunda", () => {
    expect(dataPostagem("11:00:00", new Date("2026-11-29T12:00:00Z"))).toBe("2026-11-30");
  });
  it("CD sem corte mantém hoje, inclusive fim de semana", () => {
    expect(dataPostagem(null, new Date("2026-11-29T15:00:00Z"))).toBe("2026-11-29");
  });
  it("fallback soma prazo em dias úteis à postagem, não à cotação", () => {
    expect(somarDiasUteis("2026-12-04", 2)).toBe("2026-12-08");
    expect(somarDiasUteis("2026-11-30", 0)).toBe("2026-11-30");
  });
  it("dtEvento usa dd-MM-yyyy e dataMaxima admite formato oficial", () => {
    expect(dataApi("2026-11-30")).toBe("30-11-2026");
    expect(lerDataMaxima("2026-12-02T23:59:59")).toBe("2026-12-02");
    expect(lerDataMaxima("02/12/2026")).toBe("2026-12-02");
  });
  it("só repete prazo quando dtEvento é recusado, nunca para cobertura", () => {
    expect(eventoRecusado(new Error("HTTP 400: dtEvento inválido"))).toBe(true);
    expect(eventoRecusado(new Error("HTTP 400: PRZ-008: Serviço indisponível para o trecho informado"))).toBe(false);
    expect(eventoRecusado(new Error("HTTP 500: falha no serviço"))).toBe(false);
  });
});
describe("Correios Expresso: origem e preço", () => {
  it("Site SP inclui todos os expressos na ordem da dimensão", () => {
    expect(servicosDaOrigem(servicos, "01139-000", "01139000").map((s) => s.codigo_servico)).toEqual(["03204", "03158", "03140", "03220", "03298"]);
  });
  it("XPM/SC mantém só os serviços não expressos", () => {
    expect(servicosDaOrigem(servicos, "89219600", "01139000").map((s) => s.codigo_servico)).toEqual(["03220", "03298"]);
  });
  it("expresso nunca grátis mesmo sendo o menor custo", () => {
    expect(precoClienteCorreios(20, true, 20, p)).toEqual({ gratis: false, cobrado: 27 });
  });
  it("expresso usa o mesmo acréscimo do SEDEX", () => {
    expect(precoClienteCorreios(100, true, 20, p).cobrado).toBe(115);
    expect(precoClienteCorreios(100, false, 20, p).cobrado).toBe(115);
  });
  it("gratuidade não expressa continua intacta", () => {
    expect(precoClienteCorreios(20, false, 20, p)).toEqual({ gratis: true, cobrado: 0 });
  });
  it("expresso ausente não recebe plano B nem cartão", () => {
    const opcoes = opcoesCorreiosVd(servicos, [], p, { disponivel: true, preco: 50, faixa: "SP", motivo: null });
    expect(opcoes.map((o) => o.modal)).toEqual(["sedex", "pac"]);
    expect(opcoes[0].cobrado).toBe(50);
  });
  it("PRZ-008/ERP-006 nunca oferecem cartão expresso", () => {
    const opcoes = opcoesCorreiosVd(servicos, [{ codigo: "03158", servico: "SEDEX 10", preco: 20, prazo_dias: 1, erro: "PRZ-008" }], p);
    expect(opcoes.some((o) => o.modal === "sedex10")).toBe(false);
  });
  it.each(["PRZ-008", "ERP-006"])("%s esconde também o serviço comum sem cobertura e não usa tabela", (erro) => {
    const opcoes = opcoesCorreiosVd(servicos, [{ codigo: "03220", servico: "SEDEX", preco: null, prazo_dias: null, erro }], p, { disponivel: true, preco: 50, faixa: "SP", motivo: null });
    expect(opcoes.some((o) => o.modal === "sedex")).toBe(false);
  });
  it("não perde a previsão e não dá grátis ao expresso mais barato", () => {
    const opcoes = opcoesCorreiosVd(servicos, [{ codigo: "03140", servico: "SEDEX 12", preco: 20, prazo_dias: 1, erro: null, data_prevista: "2026-12-02", data_postagem: "2026-12-01" }], p);
    expect(opcoes[0]).toMatchObject({ modal: "sedex12", data_prevista: "2026-12-02", data_postagem: "2026-12-01", gratis: false, cobrado: 27 });
  });
});