// One photo policy for preview and spreadsheet generation; eligibility never depends on edited titles.
import type { Midia, Produto } from './regras.ts';
import { tituloPadrao } from './titulos.ts';

export const FOTOS_MAX = 10;
export const FOTO_LARGURA_MIN = 500;
export type OrigemFoto = 'variante' | 'produto' | null;
export type MidiaCompartilhada = Midia & { cod_cadastro: string; hash_sha256?: string | null; url_original?: string | null };
export interface ParFoto { sku: string; cod_cadastro: string; cor: string | null; cor_nome?: string | null }
export interface MembroAgrupamento { agrupamento_id: string; sku: string }

export function skusEmAgrupamentoMultiplo(membros: MembroAgrupamento[]): Set<string> {
  const grupos = new Map<string, Set<string>>();
  for (const m of membros) grupos.set(m.agrupamento_id, new Set([...(grupos.get(m.agrupamento_id) ?? []), m.sku]));
  return new Set([...grupos.values()].filter(skus => skus.size > 1).flatMap(skus => [...skus]));
}

const cor = (p: ParFoto) => (p.cor_nome?.trim() || p.cor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/metallic/g, 'metalic');
const identidadeUrl = (s: string) => { try { const u = new URL(s); return `${u.origin}${u.pathname}`; } catch { return s; } };

/** Use the same immutable family identity as titulos.ts, even with grouping switched off. */
export function reservasPermitidas(produtos: Produto[], paresAtivos: ParFoto[], midiasProduto: MidiaCompartilhada[], agrupados: Set<string>): Set<string> {
  const chave = (p: Produto) => JSON.stringify([p.categoria_path, tituloPadrao(p, true)]);
  const tamanhos = new Map<string, number>();
  for (const p of produtos) tamanhos.set(chave(p), (tamanhos.get(chave(p)) ?? 0) + 1);
  const porCod = new Map(paresAtivos.map(p => [p.cod_cadastro, p]));
  const porFoto = new Map<string, Set<string>>();
  for (const m of midiasProduto) {
    if (!m.ativo || m.tipo !== 'foto' || m.vinculo !== 'produto' || !porCod.has(m.cod_cadastro)) continue;
    const ids = [m.hash_sha256 ? `hash:${m.hash_sha256}` : null, m.url_original ? identidadeUrl(m.url_original) : null, m.url_fonte ? identidadeUrl(m.url_fonte) : null].filter((s): s is string => !!s);
    for (const id of ids) porFoto.set(id, new Set([...(porFoto.get(id) ?? []), m.cod_cadastro]));
  }
  const compartilhadas = new Set<string>();
  for (const cods of porFoto.values()) {
    const cores = new Set([...cods].map(c => { const p = porCod.get(c); return p ? cor(p) : ''; }));
    if (cores.size > 1) for (const c of cods) compartilhadas.add(c);
  }
  return new Set(produtos.filter(p => tamanhos.get(chave(p)) === 1 && !agrupados.has(p.sku) && !compartilhadas.has(p.cod_cadastro)).map(p => p.sku));
}

/** Capa → demais, images only, ML channel when tagged, known width >=500, ten unique URLs. */
export function fotosDoProduto(midias: Midia[], vinculo: 'variante' | 'produto' = 'variante'): string[] {
  const ok = midias.filter(m => m.tipo === 'foto' && m.vinculo === vinculo && m.ativo && !!m.url_fonte && (!m.canais?.length || m.canais.includes('ml')) && (m.largura_px == null || m.largura_px >= FOTO_LARGURA_MIN));
  ok.sort((a, b) => Number(!!b.principal) - Number(!!a.principal) || (a.ordem ?? 9999) - (b.ordem ?? 9999));
  return [...new Set(ok.flatMap(m => m.url_fonte ? [m.url_fonte] : []))].slice(0, FOTOS_MAX);
}

export function selecionarFotos(p: Pick<Produto, 'midias' | 'foto_produto_permitida'>): { urls: string[]; origem: OrigemFoto } {
  const variantes = fotosDoProduto(p.midias);
  if (variantes.length) return { urls: variantes, origem: 'variante' };
  const produto = p.foto_produto_permitida ? fotosDoProduto(p.midias, 'produto') : [];
  return { urls: produto, origem: produto.length ? 'produto' : null };
}