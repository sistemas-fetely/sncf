import { describe, it, expect } from "vitest";
import { filtrarOrdenarFila, resumoFila, type LinhaFilaComissao } from "./fila";
const linha = (extrato_id: string, fase_ordem: number, dias_atraso: number, responsavel: LinhaFilaComissao["responsavel"], valor_total = 10): LinhaFilaComissao => ({ extrato_id, fase_ordem, dias_atraso, responsavel, valor_total, vendedor_id: "v", representante: "Representante", competencia: "2026-11-01", competencia_apuracao: "2026-10-01", fase: "fechado", fase_rotulo: "Fechado", prazo: "2026-11-10", pendencia: "Pendente", acao: "nenhuma", tem_contraparte: true, documento_status: null, cpr_id: null, cpr_status: null, rota_detalhe: "" });
describe("fila de comissões", () => {
  it("conciliado sem data sai da fila e dos totais: quatro extratos, A pagar 784,59", () => {
    const pago = { ...linha("lucia-set", 6, 46, "financeiro", 569.73), cpr_status: "conciliado" };
    const dados = [pago, linha("anne", 6, 15, "financeiro", 784.59), linha("lucia-out", 2, 20, "representante", 723.14), linha("everson", 2, 20, "representante", 196.23), linha("carine", 2, 20, "representante", 89.86)];
    expect(filtrarOrdenarFila(dados)).toHaveLength(4);
    expect(filtrarOrdenarFila(dados).some(l => l.extrato_id === "lucia-set")).toBe(false);
    expect(resumoFila(dados)).toEqual({ porResponsavel: { representante: 3, adm: 0, financeiro: 1, sistema: 0 }, aPagar: 784.59, vencido: 1793.82 });
    expect(filtrarOrdenarFila([{ ...pago, cpr_status: "pago" }])).toEqual([]);
  });
  it("filtra os responsáveis vindos de resp sem excluir sistema da visão geral", () => {
    const dados = [linha("a", 2, 20, "representante"), linha("b", 4, 15, "adm"), linha("c", 6, 15, "financeiro"), linha("d", 5, 15, "sistema")];
    for (const resp of ["representante", "adm", "financeiro", "sistema"]) expect(filtrarOrdenarFila(dados, resp).map(l => l.responsavel)).toEqual([resp]);
    expect(filtrarOrdenarFila(dados)).toHaveLength(4);
    expect(filtrarOrdenarFila(dados, "invalido")).toHaveLength(4);
  });
  it("ordena por atraso desc e fase asc sem alterar a entrada", () => {
    const dados = [linha("c", 6, 15, "financeiro"), linha("b", 4, 15, "adm"), linha("a", 2, 20, "representante")];
    expect(filtrarOrdenarFila(dados).map(l => l.extrato_id)).toEqual(["a", "b", "c"]);
    expect(dados.map(l => l.extrato_id)).toEqual(["c", "b", "a"]);
  });
  it("A pagar soma apenas fases 4 a 6; Vencido soma valores com atraso", () => {
    expect(resumoFila([linha("a", 2, 20, "representante", 196.23), linha("b", 4, 0, "adm", 89.86), linha("c", 5, 0, "sistema", 723.14), linha("d", 6, 15, "financeiro", 784.59)]))
      .toEqual({ porResponsavel: { representante: 1, adm: 1, financeiro: 1, sistema: 1 }, aPagar: 1597.59, vencido: 980.82 });
  });
});