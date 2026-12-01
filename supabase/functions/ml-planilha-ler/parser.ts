// F0 · Leitor das planilhas "Modifique seus anúncios" do Mercado Livre (29/11/2026).
// Anúncios: aba "Anúncios", linha 1 = chaves, dados da linha 7. Fichas técnicas: uma aba por
// categoria (ignora "Ajuda"/"hidden"), linha 1 = chaves, linha 2 = tipo, linha 4 = rótulo, dados da 5.
// Sempre pelas chaves da linha 1, nunca por posição. "-" = vazio.
export type Matriz = unknown[][];
export type Abas = Record<string, Matriz>;

export const CHAVES_ANUNCIOS = ["ITEM_ID", "PRICE", "STATUS"];
export const CHAVES_FICHAS = ["ID", "DOMAIN_ID"];
const OPCIONAIS_ANUNCIOS = ["FAMILY_ID", "PRODUCT_NUMBER", "SKU", "TITLE", "QUANTITY", "SALE_PRICE", "CONDITION", "DESCRIPTION", "SHIPPING_METHOD", "SHIPPING_COST_MARKETPLACE", "LISTING_TYPE", "CATEGORY", "WARRANTY_TYPE", "WARRANTY_TIME", "WARRANTY_TIME_UNIT", "SHIPPING_HEIGHT", "SHIPPING_WIDTH", "SHIPPING_DEPTH", "SHIPPING_WEIGHT", ...Array.from({ length: 5 }, (_, i) => [`TIERED_PRICING_QUANTITY_${i + 1}`, `TIERED_PRICING_PRICE_${i + 1}`]).flat()];
const OPCIONAIS_FICHAS = ["FAMILY_ID", "PRODUCT_NUMBER", "SKU", "CATEGORY_ID", "TITLE"];
const FIXAS_FICHA = new Set(["FAMILY_ID", "ID", "PRODUCT_NUMBER", "SKU", "VARIATION_ID", "DOMAIN_ID", "CATEGORY_ID", "PARENT_CATEGORY_ID", "TITLE"]);
const IGNORAR = new Set(["ajuda", "hidden"]);

export function vazio(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" || s === "-" ? null : s;
}
export function numero(v: unknown): number | null {
  const s = vazio(v); if (s == null) return null;
  if (typeof v === "number") return v;
  const t = s.replace(/[^\d,.-]/g, "");
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
}

export function detectarTipo(abas: Abas): "anuncios" | "fichas" {
  if (Object.keys(abas).some((n) => n.trim() === "Anúncios")) return "anuncios";
  const cats = Object.keys(abas).filter((n) => !IGNORAR.has(n.trim().toLowerCase()));
  if (cats.length && cats.some((n) => (abas[n][0] ?? []).map((c) => String(c ?? "").trim()).includes("DOMAIN_ID"))) return "fichas";
  throw new Error(`Planilha não reconhecida: abas ${Object.keys(abas).join(", ")} — esperava "Anúncios" ou abas de categoria com DOMAIN_ID.`);
}

function indice(cab: unknown[], obrig: string[], aba: string) {
  const ix = new Map<string, number>();
  cab.forEach((c, i) => { const k = String(c ?? "").trim(); if (k && !ix.has(k)) ix.set(k, i); });
  const falta = obrig.filter((k) => !ix.has(k));
  if (falta.length) throw new Error(`Aba "${aba}": falta a chave ${falta.join(", ")} na linha 1. Chaves presentes: ${[...ix.keys()].join(", ") || "(nenhuma)"}.`);
  return ix;
}

export function colunasAusentes(abas: Abas, tipo: "anuncios" | "fichas"): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [nome, matriz] of Object.entries(abas)) {
    if (tipo === "anuncios" ? nome.trim() !== "Anúncios" : IGNORAR.has(nome.trim().toLowerCase())) continue;
    const presentes = new Set((matriz[0] ?? []).map((c) => String(c ?? "").trim()).filter(Boolean));
    if (!presentes.size) continue;
    const faltantes = (tipo === "anuncios" ? OPCIONAIS_ANUNCIOS : OPCIONAIS_FICHAS).filter((k) => !presentes.has(k));
    if (faltantes.length) out[nome] = faltantes;
  }
  return out;
}

/** A coluna ausente não apaga o vínculo: o MLB exato resolve o SKU pelo espelho. */
export function resolverSkuAusente<T extends { mlb: string; sku: string | null; aba_planilha?: string; categoria_aba?: string }>(linhas: T[], ausentes: Record<string, string[]>, espelho: Map<string, string | null>): T[] {
  return linhas.map((l) => ausentes[l.aba_planilha ?? l.categoria_aba ?? ""]?.includes("SKU")
    ? { ...l, sku: espelho.get(l.mlb) ?? null } : l);
}

export interface LinhaAnuncio {
  mlb: string; family_id: string | null; product_number: string | null; sku: string | null; titulo: string | null;
  estoque: number | null; preco: number | null; preco_promocional: number | null; atacado: { qtd: number; preco: number }[];
  condicao: string | null; descricao: string | null; forma_entrega: string | null; custo_envio: string | null;
  tipo_anuncio: string | null; estado: string | null; garantia: Record<string, string | null>; categoria: string | null;
  envio_altura_cm: number | null; envio_largura_cm: number | null; envio_profundidade_cm: number | null; envio_peso_kg: number | null;
  aba_planilha: string; linha_planilha: number; // posição real (1-based) — base do gerador F2
}

export function lerAnuncios(abas: Abas): LinhaAnuncio[] {
  const nome = Object.keys(abas).find((n) => n.trim() === "Anúncios");
  if (!nome) throw new Error('Aba "Anúncios" não encontrada.');
  const m = abas[nome];
  const ix = indice(m[0] ?? [], CHAVES_ANUNCIOS, nome);
  const g = (r: unknown[], k: string) => { const i = ix.get(k); return i === undefined ? null : r[i]; };
  const out: LinhaAnuncio[] = [];
  for (let i = 6; i < m.length; i++) {
    const r = m[i] ?? [];
    const mlb = vazio(g(r, "ITEM_ID")); if (!mlb) continue;
    const rn = (r as any).__rowNum__;
    const linha_planilha = typeof rn === "number" ? rn + 1 : i + 1;
    const atacado: { qtd: number; preco: number }[] = [];
    for (let i = 1; i <= 5; i++) {
      const q = numero(g(r, `TIERED_PRICING_QUANTITY_${i}`)), p = numero(g(r, `TIERED_PRICING_PRICE_${i}`));
      if (q != null && p != null) atacado.push({ qtd: q, preco: p });
    }
    out.push({
      mlb, family_id: vazio(g(r, "FAMILY_ID")), product_number: vazio(g(r, "PRODUCT_NUMBER")), sku: vazio(g(r, "SKU")), titulo: vazio(g(r, "TITLE")),
      estoque: numero(g(r, "QUANTITY")), preco: numero(g(r, "PRICE")), preco_promocional: numero(g(r, "SALE_PRICE")), atacado,
      condicao: vazio(g(r, "CONDITION")), descricao: vazio(g(r, "DESCRIPTION")), forma_entrega: vazio(g(r, "SHIPPING_METHOD")),
      custo_envio: vazio(g(r, "SHIPPING_COST_MARKETPLACE")), tipo_anuncio: vazio(g(r, "LISTING_TYPE")), estado: vazio(g(r, "STATUS")),
      garantia: { tipo: vazio(g(r, "WARRANTY_TYPE")), tempo: vazio(g(r, "WARRANTY_TIME")), unidade: vazio(g(r, "WARRANTY_TIME_UNIT")) },
      categoria: vazio(g(r, "CATEGORY")),
      envio_altura_cm: numero(g(r, "SHIPPING_HEIGHT")), envio_largura_cm: numero(g(r, "SHIPPING_WIDTH")),
      envio_profundidade_cm: numero(g(r, "SHIPPING_DEPTH")), envio_peso_kg: numero(g(r, "SHIPPING_WEIGHT")),
      aba_planilha: nome, linha_planilha,
    });
  }
  return out;
}

export interface LinhaFicha {
  mlb: string; family_id: string | null; product_number: string | null; sku: string | null; domain_id: string | null;
  category_id: string | null; categoria_aba: string; titulo: string | null;
  atributos: Record<string, { valor: string; unidade: string | null; rotulo: string | null; tipo: string | null }>;
}

export function lerFichas(abas: Abas): LinhaFicha[] {
  const out = new Map<string, LinhaFicha>();
  for (const [nome, m] of Object.entries(abas)) {
    if (IGNORAR.has(nome.trim().toLowerCase())) continue;
    const cab = (m[0] ?? []).map((c) => String(c ?? "").trim());
    if (!cab.length || cab.every((c) => !c)) continue;
    const ix = indice(cab, CHAVES_FICHAS, nome);
    const tipos = m[1] ?? [], rotulos = m[3] ?? [];
    const g = (r: unknown[], k: string) => { const i = ix.get(k); return i === undefined ? null : r[i]; };
    // ATTRIBUTE_UNIT acompanha o atributo à esquerda
    const unidadeDe = new Map<number, number>();
    cab.forEach((_, i) => { if (String(tipos[i] ?? "").trim() === "ATTRIBUTE_UNIT") { for (let j = i - 1; j >= 0; j--) if (String(tipos[j] ?? "").trim() === "ATTRIBUTE") { unidadeDe.set(j, i); break; } } });
    for (const r of m.slice(4)) {
      const mlb = vazio(g(r, "ID")); if (!mlb) continue;
      const atributos: LinhaFicha["atributos"] = {};
      cab.forEach((k, i) => {
        const tipo = String(tipos[i] ?? "").trim() || null;
        if (!k || FIXAS_FICHA.has(k) || tipo === "ATTRIBUTE_UNIT") return;
        const v = vazio(r[i]); if (v == null) return;
        const unidade = unidadeDe.get(i);
        const u = unidade === undefined ? null : vazio(r[unidade]);
        atributos[k] = { valor: v, unidade: u, rotulo: vazio(rotulos[i]), tipo };
      });
      out.set(mlb, {
        mlb, family_id: vazio(g(r, "FAMILY_ID")), product_number: vazio(g(r, "PRODUCT_NUMBER")), sku: vazio(g(r, "SKU")),
        domain_id: vazio(g(r, "DOMAIN_ID")), category_id: vazio(g(r, "CATEGORY_ID")), categoria_aba: nome, titulo: vazio(g(r, "TITLE")), atributos,
      });
    }
  }
  return [...out.values()];
}

/** LOCAL_PICKUP por MLB (não vai para ml_anuncio_planilha; só alimenta a conferência das gerações). */
export function retiradaPorMlb(abas: Abas): Map<string, string | null> {
  const nome = Object.keys(abas).find((n) => n.trim() === "Anúncios");
  const out = new Map<string, string | null>();
  if (!nome) return out;
  const m = abas[nome]; const ix = indice(m[0] ?? [], CHAVES_ANUNCIOS, nome); const i = ix.get("LOCAL_PICKUP");
  if (i === undefined) return out;
  for (let r = 6; r < m.length; r++) { const mlb = vazio((m[r] ?? [])[ix.get("ITEM_ID")!]); if (mlb && !out.has(mlb)) out.set(mlb, vazio((m[r] ?? [])[i])); }
  return out;
}
