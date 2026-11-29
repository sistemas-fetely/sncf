import { describe, expect, it } from "vitest";
import { precoMlTexto, seloMl } from "./mesaMl";

describe("seloMl", () => {
  it("sem anúncio → vermelho", () => {
    expect(seloMl({ ml_qtd_anuncios: null })).toEqual({ cor: "vermelho", tooltip: "Mercado Livre: sem anúncio" });
  });
  it("1 anúncio publicado → verde", () => {
    const s = seloMl({ ml_qtd_anuncios: 1, ml_qtd_publicados: 1, ml_qtd_pausados: 0 });
    expect(s.cor).toBe("verde");
    expect(s.tooltip).toBe("Mercado Livre: 1 anúncio · 1 publicado");
  });
  it("2 anúncios, 1 publicado e 1 pausado → verde com tooltip completo", () => {
    expect(seloMl({ ml_qtd_anuncios: 2, ml_qtd_publicados: 1, ml_qtd_pausados: 1 }).tooltip)
      .toBe("Mercado Livre: 2 anúncios · 1 publicado, 1 pausado");
  });
  it("anúncio mas nenhum publicado → âmbar", () => {
    expect(seloMl({ ml_qtd_anuncios: 1, ml_qtd_publicados: 0, ml_qtd_pausados: 1 }).cor).toBe("ambar");
  });
});

describe("precoMlTexto", () => {
  it("promocional mostra de → para", () => {
    expect(precoMlTexto(24.9, 19.9)).toMatch(/24,90 → 19,90$/);
  });
  it("sem promocional mostra só o preço", () => {
    expect(precoMlTexto(24.9, null)).toMatch(/24,90$/);
  });
});
