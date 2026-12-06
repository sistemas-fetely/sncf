// Agrupa os motivos de bloqueio do "Anunciar em massa" por tipo e diz onde corrigir cada um.
import { ehBloqueioTitulo } from './mlAnuncioNovo';

export type TipoBloqueioMl = 'titulo' | 'foto' | 'preco' | 'dimensoes' | 'atributo' | 'outros';
export const TIPOS_BLOQUEIO_ML: { tipo: TipoBloqueioMl; rotulo: string; onde: string }[] = [
  { tipo: 'titulo', rotulo: 'Título', onde: 'Catálogo › planilha, coluna Nome Comercial - Meli (ou edite o título aqui)' },
  { tipo: 'foto', rotulo: 'Sem foto', onde: 'Destinos › Fotos' },
  { tipo: 'preco', rotulo: 'Sem preço', onde: 'Destinos › Preço' },
  { tipo: 'dimensoes', rotulo: 'Sem dimensões', onde: 'Catálogo › planilha, peso e medidas' },
  { tipo: 'atributo', rotulo: 'Atributo faltando', onde: 'Atributo do ML sem mapeamento — avisar o time de sistema' },
  { tipo: 'outros', rotulo: 'Outros', onde: 'Ver o texto do motivo' },
];
const ONDE = new Map(TIPOS_BLOQUEIO_ML.map(t => [t.tipo, t.onde]));

export function tipoBloqueioMl(motivo: string): TipoBloqueioMl {
  const m = motivo.trim().toLowerCase();
  if (m.startsWith('nomes comerciais diferentes')) return 'outros';
  if (ehBloqueioTitulo(m)) return 'titulo';
  if (m.startsWith('sem foto') || /^falta fotos na categoria /.test(m)) return 'foto';
  if (m.startsWith('sem preço')) return 'preco';
  if (m.startsWith('sem dimens')) return 'dimensoes';
  if (/^falta .+ na categoria /.test(m)) return 'atributo';
  return 'outros';
}
export const ondeCorrigirMl = (motivo: string) => ONDE.get(tipoBloqueioMl(motivo))!;
/** Nome do atributo em "falta X na categoria Y". */
export const atributoFaltante = (motivo: string) => /^falta (.+?) na categoria /i.exec(motivo.trim())?.[1] ?? null;

export type FiltroBloqueioMl = 'todos' | 'prontos' | 'bloqueados' | TipoBloqueioMl;
export function correspondeFiltroMl(motivos: string[], filtro: FiltroBloqueioMl): boolean {
  if (filtro === 'todos') return true;
  if (filtro === 'prontos') return motivos.length === 0;
  if (filtro === 'bloqueados') return motivos.length > 0;
  return motivos.some(m => tipoBloqueioMl(m) === filtro);
}

/** Contagem de produtos por card; um produto conta uma vez por tipo. */
export function resumoBloqueiosMl(linhas: { motivos: string[] }[]) {
  const porTipo = Object.fromEntries(TIPOS_BLOQUEIO_ML.map(t => [t.tipo, 0])) as Record<TipoBloqueioMl, number>;
  const atributos = new Map<string, number>();
  const outros = new Map<string, number>();
  for (const l of linhas) {
    for (const t of new Set(l.motivos.map(tipoBloqueioMl))) porTipo[t]++;
    for (const a of new Set(l.motivos.filter(m => tipoBloqueioMl(m) === 'atributo').map(atributoFaltante).filter((x): x is string => !!x))) atributos.set(a, (atributos.get(a) ?? 0) + 1);
    for (const o of new Set(l.motivos.filter(m => tipoBloqueioMl(m) === 'outros'))) outros.set(o, (outros.get(o) ?? 0) + 1);
  }
  const bloqueados = linhas.filter(l => l.motivos.length).length;
  return { elegiveis: linhas.length, prontos: linhas.length - bloqueados, bloqueados, porTipo,
    atributos: [...atributos].map(([nome, qtd]) => ({ nome, qtd })).sort((a, b) => b.qtd - a.qtd),
    outros: [...outros].map(([texto, qtd]) => ({ texto, qtd })).sort((a, b) => b.qtd - a.qtd) };
}

const normCat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
/** Mesma regra de abaDaCategoria da edge: caminho igual, ou trecho final quando a categoria não tem ">". */
export function abaDaCategoriaMl<A extends { categoria: string }>(abas: A[], categoria: string): A | null {
  const c = normCat(categoria);
  return abas.find(a => normCat(a.categoria) === c) ?? (!categoria.includes('>') ? abas.find(a => normCat(a.categoria).endsWith(c)) ?? null : null);
}

/** Categorias da fila sem aba no modelo e abas do modelo sem nenhum produto. */
export function categoriasDoModeloMl(abas: { nome: string; categoria: string }[], linhas: { categoria_path: string }[], semAba: { categoria_path: string; qtd: number }[] = []) {
  const faltam = new Map<string, number>();
  for (const s of semAba) faltam.set(s.categoria_path, (faltam.get(s.categoria_path) ?? 0) + s.qtd);
  for (const l of linhas) if (!abaDaCategoriaMl(abas, l.categoria_path)) faltam.set(l.categoria_path, (faltam.get(l.categoria_path) ?? 0) + 1);
  const todas = [...linhas.map(l => l.categoria_path), ...semAba.map(s => s.categoria_path)];
  const abasVazias = abas.filter(a => !todas.some(c => abaDaCategoriaMl([a], c)));
  return { faltam: [...faltam].map(([categoria_path, qtd]) => ({ categoria_path, qtd })).sort((a, b) => b.qtd - a.qtd), abasVazias };
}

export function csvBloqueadosMl(linhas: { cod_cadastro: string; titulo: string; categoria_path: string; motivos: string[] }[]): string {
  const e = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return '\uFEFF' + ['código;título;categoria;motivo;onde corrigir',
    ...linhas.flatMap(l => l.motivos.map(m => [l.cod_cadastro, l.titulo, l.categoria_path, m, ondeCorrigirMl(m)].map(e).join(';')))].join('\r\n');
}
