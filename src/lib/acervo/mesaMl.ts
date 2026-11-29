// Mercado Livre na Mesa (29/11/2026): selo "M" e textos derivados do agregado ml_*
// que fn_mesa_produto devolve a partir do espelho bling_anuncio. Só leitura.
export type LinhaMl = {
  ml_qtd_anuncios?: number | null; ml_qtd_publicados?: number | null; ml_qtd_pausados?: number | null;
  ml_preco?: number | null; ml_preco_promocional?: number | null;
};
export type CorSeloMl = "verde" | "ambar" | "vermelho";

export function seloMl(l: LinhaMl): { cor: CorSeloMl; tooltip: string } {
  const qtd = Number(l.ml_qtd_anuncios ?? 0);
  if (qtd <= 0) return { cor: "vermelho", tooltip: "Mercado Livre: sem anúncio" };
  const pub = Number(l.ml_qtd_publicados ?? 0);
  const pau = Number(l.ml_qtd_pausados ?? 0);
  const outros = qtd - pub - pau;
  const partes = [
    pub > 0 && `${pub} ${pub === 1 ? "publicado" : "publicados"}`,
    pau > 0 && `${pau} ${pau === 1 ? "pausado" : "pausados"}`,
    outros > 0 && `${outros} ${outros === 1 ? "encerrado/em revisão" : "encerrados/em revisão"}`,
  ].filter(Boolean).join(", ");
  return {
    cor: pub > 0 ? "verde" : "ambar",
    tooltip: `Mercado Livre: ${qtd} ${qtd === 1 ? "anúncio" : "anúncios"} · ${partes}`,
  };
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "R$ 24,90 → 19,90" quando há promocional diferente do preço; senão "R$ 24,90". */
export function precoMlTexto(preco: number | null | undefined, promo: number | null | undefined): string | null {
  if (preco == null) return promo != null ? brl(Number(promo)) : null;
  const p = Number(preco);
  if (promo != null && Number(promo) > 0 && Math.abs(Number(promo) - p) >= 0.01) return `${brl(p)} → ${num(Number(promo))}`;
  return brl(p);
}
