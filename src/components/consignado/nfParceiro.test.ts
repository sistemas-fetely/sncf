import { describe, expect, it } from "vitest";
import { escolhaCompleta, parametrosClassificacao, podeConfirmarNf, linhasPrevia } from "./nfParceiro";
const base = { stageId: "nf-26669", classe: "devolucao" as const, centro: "CD", acordo: "acordo", acerto: "acerto", motivo: "Teste" };
describe("porta única da NF", () => {
  it("devolução exige centro ativo escolhido e não transmite acordo/acerto", () => {
    expect(escolhaCompleta({ ...base, centro: "" })).toBe(false);
    expect(parametrosClassificacao(base, true)).toMatchObject({ p_centro_destino: "CD", p_acordo_id: null, p_acerto_id: null, p_dry_run: true });
  });
  it("bonificação exige acordo e limpa destinos das outras classes", () => {
    expect(escolhaCompleta({ ...base, classe: "bonificacao", acordo: "" })).toBe(false);
    expect(parametrosClassificacao({ ...base, classe: "bonificacao" }, false)).toMatchObject({ p_acordo_id: "acordo", p_acerto_id: null, p_centro_destino: null, p_dry_run: false });
  });
  it("retorno simbólico exige acerto aberto escolhido", () => {
    expect(escolhaCompleta({ ...base, classe: "retorno_simbolico", acerto: "" })).toBe(false);
    expect(parametrosClassificacao({ ...base, classe: "retorno_simbolico" }, true)).toMatchObject({ p_acerto_id: "acerto", p_acordo_id: null, p_centro_destino: null });
  });
  it("não confirma sem prévia ou com qualquer trava do banco", () => {
    expect(podeConfirmarNf(undefined)).toBe(false); expect(podeConfirmarNf({ ok: false })).toBe(false);
    expect(podeConfirmarNf({ ok: true, travas: ["sem saldo"] })).toBe(false);
    expect(podeConfirmarNf({ ok: true, travados: ["sem correspondência"] })).toBe(false);
    expect(podeConfirmarNf({ ok: true, travas: [] })).toBe(true);
  });
  it("normaliza prévia legada sem perder descrição, quantidade ou valores da NF", () => {
    expect(linhasPrevia({ ok: true, itens: 1, previa: [{ sku: "JOGO", qtd: 1, saldo_antes: 5 }] }, [{ sku: "JOGO", descricao: "Jogo americano", quantidade: 1, valor_total: 19.08 }])).toEqual([{ sku: "JOGO", descricao: "Jogo americano", quantidade: 1, qtd: 1, saldo_antes: 5, valor_total: 19.08 }]);
  });
});