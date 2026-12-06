// One photo policy for preview and spreadsheet generation; eligibility never depends on edited titles.
export interface Midia { tipo: string; vinculo: string | null; principal: boolean | null; ordem: number | null; url_fonte: string | null; largura_px: number | null; ativo: boolean; canais: string[] | null }
interface ComFotos { midias: Midia[]; foto_produto_permitida?: boolean; fotos_produto_exclusivas?: string[] }

export const FOTOS_MAX = 10;
export const FOTO_LARGURA_MIN = 500;
export type OrigemFoto = 'variante' | 'produto' | null;
export type MidiaCompartilhada = Midia & { cod_cadastro: string; hash_sha256?: string | null; url_original?: string | null; shopify_product_id?: string | null };
export interface ParFoto { sku: string; cod_cadastro: string; cor: string | null; cor_nome?: string | null }
export interface MembroAgrupamento { agrupamento_id: string; sku: string }

export function skusEmAgrupamentoMultiplo(membros: MembroAgrupamento[]): Set<string> {
  const grupos = new Map<string, Set<string>>();
  for (const m of membros) grupos.set(m.agrupamento_id, new Set([...(grupos.get(m.agrupamento_id) ?? []), m.sku]));
  return new Set([...grupos.values()].filter(skus => skus.size > 1).flatMap(skus => [...skus]));
}

const identidadeUrl = (s: string) => { try { const u = new URL(s); return `${u.origin}${u.pathname}`; } catch { return s; } };
export interface PaiShopify { shopify_id: string; variants: { sku?: string | null }[] | null }
const idPai = (s: string) => s.split('/').pop() ?? s;

export function skusEmPaiCompartilhado(pais: PaiShopify[], paresAtivos: ParFoto[], midias: MidiaCompartilhada[]): Set<string> {
  const ativos = new Set(paresAtivos.map(p => p.sku)), porCod = new Map(paresAtivos.map(p => [p.cod_cadastro, p.sku]));
  const grupos = new Map<string, Set<string>>();
  for (const pai of pais) grupos.set(idPai(pai.shopify_id), new Set((pai.variants ?? []).flatMap(v => v.sku && ativos.has(v.sku) ? [v.sku] : [])));
  for (const m of midias) {
    const sku = porCod.get(m.cod_cadastro);
    if (!m.ativo || !sku || !m.shopify_product_id) continue;
    const id = idPai(m.shopify_product_id);
    grupos.set(id, new Set([...(grupos.get(id) ?? []), sku]));
  }
  return new Set([...grupos.values()].filter(skus => skus.size > 1).flatMap(skus => [...skus]));
}

/** Exclusivity is about media and shared parents, never family size or the color of the other product. */
export function reservasPermitidas(produtos: { sku: string; cod_cadastro: string }[], paresAtivos: ParFoto[], midias: MidiaCompartilhada[]): Map<string, string[]> {
  const porCod = new Map(paresAtivos.map(p => [p.cod_cadastro, p]));
  const porFoto = new Map<string, Set<string>>();
  const identidades: string[][] = [];
  for (const m of midias) {
    if (!m.ativo || m.tipo !== 'foto' || !porCod.has(m.cod_cadastro)) continue;
    const ids = [m.hash_sha256 ? `hash:${m.hash_sha256}` : null, m.url_original ? identidadeUrl(m.url_original) : null, m.url_fonte ? identidadeUrl(m.url_fonte) : null].filter((s): s is string => !!s);
    identidades.push(ids);
    for (const id of ids) porFoto.set(id, new Set([...(porFoto.get(id) ?? []), m.cod_cadastro]));
  }
  const compartilhadas = new Set([...porFoto].filter(([, cods]) => cods.size > 1).map(([id]) => id));
  // A source URL may appear on another row without its original/hash; carry sharing across aliases.
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const ids of identidades) if (ids.some(id => compartilhadas.has(id))) {
      for (const id of ids) if (!compartilhadas.has(id)) { compartilhadas.add(id); mudou = true; }
    }
  }
  return new Map(produtos.map(p => {
    const exclusivas = midias.filter(m => {
      if (m.cod_cadastro !== p.cod_cadastro) return false;
      const ids = [m.hash_sha256 ? `hash:${m.hash_sha256}` : null, m.url_original ? identidadeUrl(m.url_original) : null, m.url_fonte ? identidadeUrl(m.url_fonte) : null].filter((s): s is string => !!s);
      return ids.length > 0 && ids.every(id => (porFoto.get(id)?.size ?? 0) === 1 && !compartilhadas.has(id));
    });
    return [p.sku, fotosDoProduto(exclusivas, 'produto')];
  }));
}

/** Capa → demais, images only, ML channel when tagged, known width >=500, ten unique URLs. */
export function fotosDoProduto(midias: Midia[], vinculo: 'variante' | 'produto' = 'variante'): string[] {
  const ok = midias.filter(m => m.tipo === 'foto' && m.vinculo === vinculo && m.ativo && !!m.url_fonte && (!m.canais?.length || m.canais.includes('ml')) && (m.largura_px == null || m.largura_px >= FOTO_LARGURA_MIN));
  ok.sort((a, b) => Number(!!b.principal) - Number(!!a.principal) || (a.ordem ?? 9999) - (b.ordem ?? 9999));
  return [...new Set(ok.flatMap(m => m.url_fonte ? [m.url_fonte] : []))].slice(0, FOTOS_MAX);
}

export function selecionarFotos(p: ComFotos): { urls: string[]; origem: OrigemFoto } {
  const variantes = fotosDoProduto(p.midias);
  if (variantes.length) return { urls: variantes, origem: 'variante' };
  const produto = p.fotos_produto_exclusivas ?? (p.foto_produto_permitida ? fotosDoProduto(p.midias, 'produto') : []);
  return { urls: produto, origem: produto.length ? 'produto' : null };
}