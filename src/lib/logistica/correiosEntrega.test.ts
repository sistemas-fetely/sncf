import { describe, expect, it } from "vitest";
import { carregarFeriados, diaUtil, dataApi, dataPostagem, erroHoraLimite, eventoRecusado, lerDataMaxima, precoClienteCorreios, relogioSP, servicosDaOrigem, somarDiasUteis, type ServicoCorreios } from "./correiosEntrega";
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
  it("CD sem corte mantém hoje apenas em dia útil", () => {
    expect(dataPostagem(null, new Date("2026-11-29T15:00:00Z"))).toBe("2026-11-30");
    expect(dataPostagem(null, new Date("2026-11-30T15:00:00Z"))).toBe("2026-11-30");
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

describe("Correios: feriados de postagem e reserva", () => {
  it("véspera de Natal após 11h pula feriado e fim de semana", () => {
    expect(dataPostagem("11:00:00", new Date("2026-12-24T14:01:00Z"), new Set(["2026-12-25"]))).toBe("2026-12-28");
  });
  it("25/01/2027 local SITE-SP não é dia de postagem", () => {
    const feriados = new Set(["2027-01-25"]);
    expect(diaUtil("2027-01-25", feriados)).toBe(false);
    expect(dataPostagem("11:00:00", new Date("2027-01-25T12:00:00Z"), feriados)).toBe("2027-01-26");
    expect(dataPostagem("11:00:00", new Date("2027-01-22T14:01:00Z"), feriados)).toBe("2027-01-26");
  });
  it("21/04/2027 nacional não é dia de postagem", () => {
    const feriados = new Set(["2027-04-21"]);
    expect(diaUtil("2027-04-21", feriados)).toBe(false);
    expect(dataPostagem("11:00:00", new Date("2027-04-21T12:00:00Z"), feriados)).toBe("2027-04-22");
  });
  it("reserva soma dias úteis excluindo os mesmos feriados", () => {
    expect(somarDiasUteis("2027-04-20", 2, new Set(["2027-04-21"]))).toBe("2027-04-23");
  });
  it("sem corte também pula feriados", () => {
    expect(dataPostagem(null, new Date("2027-01-25T15:00:00Z"), new Set(["2027-01-25"]))).toBe("2027-01-26");
  });
});

function calendario(erroTabela?: string) {
  const chamadas: string[][] = [];
  const sb = { from(tabela: string) {
    chamadas.push([tabela]);
    const resultado = Promise.resolve({ data: [{ data: tabela === "feriado_local" ? "2027-01-25" : "2027-01-01" }], error: tabela === erroTabela ? { message: "permission denied" } : null });
    const consulta = {
      select(c: string) { chamadas.push([tabela, "select", c]); return consulta; },
      gte(c: string, v: string) { chamadas.push([tabela, "gte", c, v]); return consulta; },
      lte(c: string, v: string) { chamadas.push([tabela, "lte", c, v]); return consulta; },
      eq(c: string, v: string) { chamadas.push([tabela, "eq", c, v]); return consulta; },
      then: resultado.then.bind(resultado),
    };
    return consulta;
  } };
  return { sb, chamadas };
}
describe("Correios: leitura única dos feriados", () => {
  it("carrega nacional e local do CD, de hoje SP até +60 dias", async () => {
    const { sb, chamadas } = calendario();
    const feriados = await carregarFeriados(sb, "SITE-SP", new Date("2026-12-01T01:00:00Z"));
    expect([...feriados].sort()).toEqual(["2027-01-01", "2027-01-25"]);
    expect(chamadas.filter((c) => c.length === 1)).toEqual([["feriado_nacional"], ["feriado_local"]]);
    expect(chamadas).toContainEqual(["feriado_local", "eq", "centro_codigo", "SITE-SP"]);
    for (const tabela of ["feriado_nacional", "feriado_local"]) {
      expect(chamadas).toContainEqual([tabela, "gte", "data", "2026-11-30"]);
      expect(chamadas).toContainEqual([tabela, "lte", "data", "2027-01-29"]);
    }
    expect(dataPostagem("11:00:00", new Date("2027-01-25T12:00:00Z"), feriados)).toBe("2027-01-26");
  });
  it.each(["feriado_nacional", "feriado_local"])("erro real de %s interrompe o calendário", async (tabela) => {
    await expect(carregarFeriados(calendario(tabela).sb, "SITE-SP")).rejects.toThrow(`${tabela}: permission denied`);
  });
  it("outra origem usa somente os feriados locais do seu CD", async () => {
    const { sb, chamadas } = calendario();
    await carregarFeriados(sb, "OUTRO-CD");
    expect(chamadas).toContainEqual(["feriado_local", "eq", "centro_codigo", "OUTRO-CD"]);
    expect(chamadas).not.toContainEqual(["feriado_local", "eq", "centro_codigo", "SITE-SP"]);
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
describe("dataPostagem com manuseio do CD (XPM-SC = 1 dia útil, sem corte)", () => {
  it("segunda útil → posta terça", () => {
    expect(dataPostagem(null, new Date("2026-11-30T15:00:00Z"), new Set(), 1)).toBe("2026-12-01");
  });
  it("sexta → posta segunda", () => {
    expect(dataPostagem(null, new Date("2026-12-04T15:00:00Z"), new Set(), 1)).toBe("2026-12-07");
  });
  it("véspera de feriado pula o feriado", () => {
    expect(dataPostagem(null, new Date("2026-12-24T15:00:00Z"), new Set(["2026-12-25"]), 1)).toBe("2026-12-28");
  });
  it("manuseio 0 mantém o corte atual", () => {
    expect(dataPostagem("11:00:00", new Date("2026-11-30T13:59:59Z"), new Set(), 0)).toBe("2026-11-30");
  });
});
