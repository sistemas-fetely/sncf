// Regra única da descrição do anúncio no Mercado Livre (anúncio novo e alteração pela planilha).
// Fonte: sncf_produtos.descricao_produto; sem ela, o texto padrão montado dos campos do produto.
// Limpeza: o ML recusa a linha inteira com emoji ou seta ("O valor inserido é inválido") — provado em 30/11/2026.

export interface ProdutoDescricao {
  descricao_produto?: string | null; nome_comercial: string | null; colecao: string | null; linha: string | null;
  cor: string | null; qtd_kit: number | null; tamanho_numero: string | null;
}

export function descricaoPadrao(p: ProdutoDescricao): string {
  const l = [p.nome_comercial ? `${p.nome_comercial}.` : "", p.colecao ? `Coleção: ${p.colecao}.` : "", p.linha ? `Linha: ${p.linha}.` : "",
    p.cor ? `Cor: ${p.cor}.` : "", p.qtd_kit ? `Quantidade: ${p.qtd_kit} ${p.qtd_kit === 1 ? "unidade" : "unidades"}.` : "", p.tamanho_numero ? `Medida: ${p.tamanho_numero}.` : ""];
  return l.filter(Boolean).join("\n");
}

const SETAS = /[ \t]*[\u2192\u2190\u2194\u21D2][ \t]*/g;
// Pictogramas, símbolos diversos/dingbats, bandeiras, tons de pele, seletor U+FE0F, ZWJ e keycap.
// ©, ® e ™ ficam (são texto comum de catálogo, não emoji).
const EMOJI = /[ \t]*(?:(?![\u00A9\u00AE\u2122])[\p{Extended_Pictographic}\u2600-\u27BF\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\uFE0E\u200D\u20E3])+[ \t]*/gu;

/** Remove emojis (com o espaço que sobra) e troca setas por ":"; nada mais muda. */
export function limparDescricaoMl(texto: string): string {
  const junta = (sep: string) => (m: string, off: number, s: string) => {
    const antes = s[off - 1], depois = s[off + m.length];
    const temAntes = antes !== undefined && antes !== "\n" && antes !== "\r";
    const temDepois = depois !== undefined && depois !== "\n" && depois !== "\r";
    if (sep === ":") return temDepois ? ": " : ":";
    return temAntes && temDepois && !/[:;,.!?)]/.test(depois) ? " " : "";
  };
  return texto.replace(SETAS, junta(":")).replace(EMOJI, junta(" "));
}

/** Texto esperado no ML e de onde veio. */
export function descricaoMl(p: ProdutoDescricao): { texto: string; origem: "catalogo" | "padrao" } {
  const cat = p.descricao_produto?.trim();
  return cat ? { texto: limparDescricaoMl(cat).trim(), origem: "catalogo" } : { texto: limparDescricaoMl(descricaoPadrao(p)).trim(), origem: "padrao" };
}

/** Comparação tolerante só a fim de linha e espaços nas pontas (o ML devolve \r\n). */
export const mesmaDescricao = (a: string | null | undefined, b: string) => (a ?? "").replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();
