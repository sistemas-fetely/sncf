import { describe, expect, it } from "vitest";
import { estimarRestanteMs, formatarDuracaoCurta, processados, somarLote, textoRestante } from "./progressoCriacaoBling";

describe("estimativa da criação no Bling", () => {
  it("antes do 1º lote mostra calculando", () => {
    expect(estimarRestanteMs(0, 0, 50)).toBeNull();
    expect(textoRestante(null)).toBe("calculando…");
  });
  it("média por produto × restantes", () => {
    expect(estimarRestanteMs(20_000, 10, 30)).toBe(40_000);
    expect(textoRestante(estimarRestanteMs(20_000, 10, 30))).toBe("~40 s");
    expect(formatarDuracaoCurta(120_000)).toBe("~2 min");
    expect(estimarRestanteMs(5000, 10, 10)).toBe(0);
  });
});

describe("contador", () => {
  it("soma criados, recusados e erros", () => {
    let c = { criados: 0, recusados: 0, erros: 0 };
    c = somarLote(c, { criados: [1, 2], recusados: [1], falhas: [] });
    c = somarLote(c, { criados: [1], falhas: [1, 2] });
    expect(c).toEqual({ criados: 3, recusados: 1, erros: 2 });
    expect(processados(c)).toBe(6);
  });
});
