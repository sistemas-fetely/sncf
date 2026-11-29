import { describe, expect, it } from "vitest";
import { chaveDaLinha, montarMensagem, type LinhaAviso } from "./MensagensVendaDireta";
import type { ServicoCorreios } from "@/hooks/pedidos/useServicosCorreios";

const servicos: ServicoCorreios[] = [
  { servico: "SEDEX HOJE", rotulo: "SEDEX Hoje", modo: "sedex_hoje", codigo_servico: "03204", expresso: true, hora_limite: "11:00", ordem: 1 },
  { servico: "SEDEX 10", rotulo: "SEDEX 10", modo: "sedex10", codigo_servico: "03158", expresso: true, hora_limite: null, ordem: 2 },
  { servico: "SEDEX 12", rotulo: "SEDEX 12", modo: "sedex12", codigo_servico: "03140", expresso: true, hora_limite: null, ordem: 3 },
];
const linha: LinhaAviso = { id: "pedido", id_externo: "VD-teste", valor_liquido: 100, cliente_nome: "Flávio", situacao: "em_transporte", modal: null, pagamento: "cartao" };
describe("Mensagens VD aceitam serviços expressos da dimensão", () => {
  it.each(servicos)("$modo classifica saída Correios e resolve o serviço", (s) => {
    const pedido = { ...linha, modal: s.modo };
    expect(chaveDaLinha(pedido, servicos)).toBe("saiu_correios");
    expect(montarMensagem("{servico}", pedido, { alerta_sem_pagamento_horas: null, retirada_endereco: null, retirada_horario: null, mensagens: null }, null, servicos)).toBe(s.rotulo);
  });
  it("novo modo da dimensão é reconhecido sem lista fixa", () => {
    expect(chaveDaLinha({ ...linha, modal: "novo_expresso" }, [{ ...servicos[0], modo: "novo_expresso" }])).toBe("saiu_correios");
    expect(chaveDaLinha({ ...linha, modal: "transportadora" }, servicos)).toBeNull();
  });
  it.each(servicos)("$modo mantém serviço expresso quando o rastreio informa só SEDEX", (s) => {
    expect(montarMensagem("{servico}", { ...linha, modal: s.modo, rastreio_servico: "SEDEX" }, { alerta_sem_pagamento_horas: null, retirada_endereco: null, retirada_horario: null, mensagens: null }, null, servicos)).toBe(s.rotulo);
  });
});