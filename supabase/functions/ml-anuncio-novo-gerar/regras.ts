// Regras de preenchimento do anúncio novo (ETAPA 3 ML-PLANILHA). Valores e colunas vêm das tabelas
// ml_atributo_map / vw_ml_ficha_produto; aqui só as regras que a view não resolve (título, fotos, preço,
// descrição, embalagem, tipo de anúncio) e a decisão de bloqueio. Nunca inventa valor.
import type { AbaModelo, Valor } from "./modelo.ts";
import { tituloIndividual, bloqueioTitulo } from './titulos.ts';
import { selecionarFotos } from './fotos.ts';
import { descricaoMl, limparDescricaoMl } from '../_shared/ml/descricao.ts';
import { exigirCodigoExterno } from '../_shared/produto-codigo.ts';
export { descricaoPadrao, descricaoMl } from '../_shared/ml/descricao.ts';
export { fotosDoProduto, FOTOS_MAX, FOTO_LARGURA_MIN } from './fotos.ts';

export const TITULO_MAX = 60;
const FISCAL = /\b(ncm|cest|cfop|origem fiscal|origem da mercadoria)\b/i;

export const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");

export interface Atributo { categoria_path: string; coluna: string; fonte: "fixo" | "campo" | "regra" | "vazio"; valor: string | null; ordem: number | null }
export interface Midia { tipo: string; vinculo: string | null; principal: boolean | null; ordem: number | null; url_fonte: string | null; largura_px: number | null; ativo: boolean; canais: string[] | null }
export interface Medida { largura_cm: number | null; altura_cm: number | null; comprimento_cm: number | null; peso_kg: number | null }
export interface Produto {
  cod_cadastro: string; sku: string; codigo_externo?: string | null; grupo: string | null; tipo: string | null; categoria_path: string;
  nome_comercial: string | null; nome_operacional?: string | null; nome_comercial_ml?: string | null; agrupamento_meli?: boolean | null; cor_nome?: string | null; estampa?: string | null; descricao_produto?: string | null; descricao_tecnica?: string | null; colecao: string | null; linha: string | null; cor: string | null; qtd_kit: number | null; tamanho_numero: string | null;
  largura_cm: number | null; altura_cm: number | null; profundidade_cm: number | null; peso_g: number | null; fase_sncf?: string | null;
  valores: Record<string, string | null>; canais: Record<string, number | null>; preco_manual: number | null;
  midias: Midia[]; medida_ref: Medida | null; foto_produto_permitida?: boolean; fotos_produto_exclusivas?: string[];
}
export interface TipoAnuncio { slug: string; texto: string }
export function corVariacao(p: Pick<Produto, 'categoria_path' | 'valores'>, mapa: Atributo[]): string | null {
  const candidatos = mapa.filter(a => a.fonte === 'campo' && a.valor === 'cor_nome');
  const a = candidatos.find(a => a.categoria_path === p.categoria_path) ?? candidatos.find(a => a.categoria_path === '*');
  return a ? p.valores[a.coluna]?.trim() || null : null;
}

/** Mapa da categoria vence o '*'; igualdade vence "começa com"; entre "começa com", o nome mais longo. */
export function casarColuna(cabecalho: string, categoria: string, mapa: Atributo[], cabecalhos: string[] = []): Atributo | null {
  const h = norm(cabecalho.split(/\r?\n/)[0]);
  const cat = mapa.filter((a) => a.categoria_path === categoria), geral = mapa.filter((a) => a.categoria_path === "*");
  for (const grupo of [cat, geral]) { const e = grupo.find((a) => norm(a.coluna) === h); if (e) return e; }
  for (const grupo of [cat, geral]) {
    const c = grupo.filter((a) => {
      const nome = norm(a.coluna);
      if (!h.startsWith(nome)) return false;
      // Only header annotations may extend a mapped name, never another field's words.
      if (!/^[\s]*[([:]/.test(h.slice(nome.length))) return false;
      return ![...cat, ...geral].some(b => norm(b.coluna) !== nome && norm(b.coluna).startsWith(nome) && h.startsWith(norm(b.coluna)))
        && !cabecalhos.some(b => norm(b) !== h && norm(b).length > nome.length && norm(b).startsWith(nome));
    }).sort((a, b) => b.coluna.length - a.coluna.length)[0];
    if (c) return c;
  }
  return null;
}

/** Caminho da linha 1 da aba × categoria_path do mapa (caminho parcial casa pelo último trecho). */
export function abaDaCategoria(abas: AbaModelo[], categoria: string): AbaModelo | null {
  const c = norm(categoria);
  return abas.find((a) => norm(a.categoria) === c) ?? (!categoria.includes(">") ? abas.find((a) => norm(a.categoria).endsWith(c)) ?? null : null);
}

const cima = (n: number | null | undefined) => n == null || !(Number(n) > 0) ? null : Math.ceil(Number(n));
/** Dimensões do produto arredondadas para cima; sem dimensão → medida de referência do grupo; sem nenhuma → null. */
export function embalagem(p: Produto): { largura: number; altura: number; profundidade: number; peso: number } | null {
  const proprio = { largura: cima(p.largura_cm), altura: cima(p.altura_cm), profundidade: cima(p.profundidade_cm), peso: p.peso_g && p.peso_g > 0 ? Math.ceil(Number(p.peso_g)) / 1000 : null };
  if (proprio.largura && proprio.altura && proprio.profundidade && proprio.peso) return proprio as never;
  const r = p.medida_ref;
  const ref = r && { largura: cima(r.largura_cm), altura: cima(r.altura_cm), profundidade: cima(r.comprimento_cm), peso: r.peso_kg && r.peso_kg > 0 ? Math.ceil(Number(r.peso_kg) * 1000) / 1000 : null };
  return ref && ref.largura && ref.altura && ref.profundidade && ref.peso ? ref as never : null;
}

export function precoDoTipo(p: Produto, slug: string): number | null {
  if (p.preco_manual != null && p.preco_manual > 0) return Number(p.preco_manual);
  const v = p.canais?.[slug];
  return v != null && Number(v) > 0 ? Number(v) : null;
}

export interface Linha { tipo: TipoAnuncio; preco: number | null; valores: Map<string, Valor>; bloqueios: string[] }
export interface Edicao { titulo?: string | null; descricao?: string | null; variacao?: string | null; titulo_bloqueio?: string }

/** Monta as linhas (uma por tipo de anúncio) de um produto numa aba. Bloqueio = motivo legível, nunca valor inventado. */
export function montarLinhas(p: Produto, aba: AbaModelo, mapa: Atributo[], tipos: TipoAnuncio[], ed: Edicao = {}): Linha[] {
  const titulo = (ed.titulo ?? tituloIndividual(p).titulo).trim();
  // Regra única (_shared/ml/descricao.ts); edição manual também passa pela limpeza do ML.
  const descricao = limparDescricaoMl(ed.descricao ?? descricaoMl(p).texto).trim();
  const fotos = selecionarFotos(p).urls;
  const emb = embalagem(p);
  return tipos.map((tipo) => {
    const preco = precoDoTipo(p, tipo.slug);
    const valores = new Map<string, Valor>();
    const bloqueios: string[] = [];
    const tituloErro = bloqueioTitulo(titulo);
    if (tituloErro) bloqueios.push(tituloErro);
    if (ed.titulo_bloqueio) bloqueios.push(ed.titulo_bloqueio);
    if (!fotos.length) bloqueios.push("sem foto da variante");
    if (preco == null) bloqueios.push(`sem preço ${tipo.texto}`);
    if (!emb) bloqueios.push("sem dimensões de embalagem");
    for (const c of aba.colunas) {
      const a = casarColuna(c.cabecalho, p.categoria_path, mapa, aba.colunas.map(c => c.cabecalho));
      let v: Valor = null;
      if (a && a.fonte === "regra") {
        const r = a.valor ?? "";
        if (r === "titulo") v = titulo;
        else if (r === "fotos") v = fotos.join(",");
        else if (r === "preco_ml") v = preco != null ? Number(preco.toFixed(2)) : null;
        else if (r === "descricao") v = descricao;
        else if (r === "tipo_anuncio") v = tipo.texto;
        else if (r === "embalagem") {
          const k = norm(a.coluna);
          v = !emb ? null : k.startsWith("largura") ? emb.largura : k.startsWith("altura") ? emb.altura : k.startsWith("profundidade") || k.startsWith("comprimento") ? emb.profundidade : k.startsWith("peso") ? emb.peso : null;
        } else v = p.valores[a.coluna] ?? null;
      } else if (a && a.fonte !== "vazio") v = p.valores[a.coluna] ?? null;
      // Override only the mapped variation column; the separate Cor attribute remains unchanged.
      // SKU de saída é código externo, mesmo quando o mapa/view legado ainda entrega SKU interno.
      if (norm(c.cabecalho.split(/\r?\n/)[0]) === 'sku') v = exigirCodigoExterno(p.sku, p.codigo_externo);
      if (a?.fonte === 'campo' && a.valor === 'cor_nome' && norm(a.coluna).startsWith('varia por:') && ed.variacao !== undefined) v = ed.variacao;
      if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) && a?.fonte !== "campo" && norm(c.cabecalho.split(/\r?\n/)[0]) !== 'sku') v = Number(v);
      if (v != null && v !== "") valores.set(c.col, v);
      else if (c.obrigatoria && !FISCAL.test(c.cabecalho)) bloqueios.push(`falta ${c.cabecalho} na categoria ${aba.categoria}`);
    }
    return { tipo, preco, valores, bloqueios: [...new Set(bloqueios)] };
  });
}
