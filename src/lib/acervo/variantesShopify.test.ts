import { describe, expect, it, vi } from "vitest";
import {
  contarResultadosVariantes,
  dividirEmLotesDeVariantes,
  motivoBotaoVariante,
  processarLotesDeVariantes,
} from "./variantesShopify";

describe("lotes de variantes do Shopify", () => {
  it("divide 20 itens em dois lotes de 10 sem descartar nenhum", () => {
    const itens = Array.from({ length: 20 }, (_, i) => `SKU-${i + 1}`);
    const lotes = dividirEmLotesDeVariantes(itens);
    expect(lotes.map((lote) => lote.length)).toEqual([10, 10]);
    expect(lotes.flat()).toEqual(itens);
  });

  it("processa 25 itens em chamadas de 10, 10 e 5 e junta as respostas", async () => {
    const itens = Array.from({ length: 25 }, (_, i) => i + 1);
    const processar = vi.fn(async (lote: number[]) => lote.map((n) => n * 2));
    const concluidos: number[] = [];
    const respostas = await processarLotesDeVariantes(itens, processar, (_r, lote) => {
      concluidos.push(lote);
    });
    expect(processar.mock.calls.map(([lote]) => lote.length)).toEqual([10, 10, 5]);
    expect(concluidos).toEqual([1, 2, 3]);
    expect(respostas.flat()).toEqual(itens.map((n) => n * 2));
  });

  it("conta todo resultado não concluído como erro", () => {
    expect(contarResultadosVariantes([
      { status: "ok" },
      { status: "ok" },
      { status: "bloqueado" },
      { status: "erro" },
    ])).toEqual({ ok: 2, erros: 2 });
  });
});

describe("motivo visível do botão de variantes", () => {
  const base = { liberado: true, carregandoPermissao: false, quantidade: 20, todosVariante: true };

  it("permite mais de 10 quando todos são variantes do mesmo produto", () => {
    expect(motivoBotaoVariante(base)).toBeNull();
  });

  it("informa permissão em verificação ou ausente", () => {
    expect(motivoBotaoVariante({ ...base, carregandoPermissao: true, liberado: false })).toBe("verificando_permissao");
    expect(motivoBotaoVariante({ ...base, liberado: false })).toBe("sem_permissao");
  });

  it("informa seleção vazia e seleção mista ou inelegível", () => {
    expect(motivoBotaoVariante({ ...base, quantidade: 0, todosVariante: false })).toBe("sem_selecao");
    expect(motivoBotaoVariante({ ...base, todosVariante: false })).toBe("selecao_invalida");
  });
});
