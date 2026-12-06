export interface IdentidadeMl { sku: string; codigo_externo?: string | null; cod_cadastro: string | null }
export interface HistoricoMl { id: number; sku: string | null; cod_cadastro: string | null; sumiu_em: string | null }
export type CartaoMl = 'todos' | 'nunca' | 'reset' | 'foto' | 'descricao';
export interface SinaisMl { nunca_anunciado: boolean; sumiu_em: string | null; tem_foto: boolean; tem_descricao: boolean }

/** Histórico por todas as identidades aceitas, sem reinterpretar a elegibilidade. */
export function classificarHistoricoMl(produto: IdentidadeMl, anuncios: HistoricoMl[]) {
  const chaves = new Set([produto.sku, produto.codigo_externo, produto.cod_cadastro].filter(Boolean));
  const pares = anuncios.filter(a => (a.sku && chaves.has(a.sku)) || (a.cod_cadastro && chaves.has(a.cod_cadastro)));
  const ativo = pares.some(a => a.sumiu_em === null);
  const datas = pares.flatMap(a => a.sumiu_em ? [a.sumiu_em] : []).sort();
  return { nunca_anunciado: pares.length === 0, sumiu_em: !ativo && datas.length ? datas[datas.length - 1] : null };
}

export function correspondeCartaoMl(linha: SinaisMl, cartao: string) {
  switch (cartao) {
    case 'nunca': return linha.nunca_anunciado;
    case 'reset': return !!linha.sumiu_em;
    case 'foto': return !linha.tem_foto;
    case 'descricao': return !linha.tem_descricao;
    default: return true;
  }
}

/** Recorta somente depois dos cálculos de família; vazio mantém a prévia inteira. */
export function recortarSelecaoMl<T extends { sku: string }>(linhas: T[], selecionados: readonly string[]) {
  if (!selecionados.length) return linhas;
  const skus = new Set(selecionados);
  return linhas.filter(l => skus.has(l.sku));
}

export function itensGeracaoMl<T extends { sku: string }>(linhas: T[], marcados: ReadonlySet<string>, selecionados: readonly string[]) {
  return recortarSelecaoMl(linhas, selecionados).filter(l => marcados.has(l.sku));
}