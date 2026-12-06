// Same operational-name family identity and title resolution for UI, generation and counts.
export interface ProdutoTitulo {
  sku: string; categoria_path: string; nome_comercial: string | null; nome_operacional?: string | null; nome_comercial_ml?: string | null; agrupamento_meli?: boolean | null; estampa?: string | null;
  grupo: string | null; colecao: string | null; cor: string | null; cor_nome?: string | null;
  qtd_kit: number | null; tamanho_numero: string | null;
}
export type OrigemTitulo = 'Meli' | 'XPM-Bling' | 'editado';
export interface TituloResolvido { titulo: string; origem: OrigemTitulo; aviso: string | null; bloqueio?: string }
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/metallic/g, 'metalic');
export const tamanhoTitulo = (s: string) => Array.from(s).length;
export const bloqueioTitulo = (titulo: string): string | null => !titulo.trim() ? 'título vazio' : tamanhoTitulo(titulo.trim()) > 60 ? `nome com ${tamanhoTitulo(titulo.trim())} caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo` : null;

/** Remove exact comma-delimited variation segments, retaining a trailing pack quantity. */
export function nomeSemCor(p: ProdutoTitulo): string {
  const valores = [p.cor_nome, p.estampa, p.cor, [p.cor, p.estampa].filter(Boolean).join(' ')].filter((c): c is string => !!c?.trim()).map(normalizar);
  const partes: string[] = [];
  (p.nome_operacional ?? '').split(',').forEach((parte, i) => {
    const texto = parte.trim();
    const quantidade = /\s*(\(\s*\d+\s*un\.?\s*\))$/i.exec(texto);
    const segmento = quantidade ? texto.slice(0, quantidade.index).trim() : texto;
    const n = normalizar(segmento).replace(/^cor\s+/, '');
    if (i > 0 && valores.includes(n)) {
      if (quantidade && partes.length) partes[partes.length - 1] += ` ${quantidade[1]}`;
    } else partes.push(texto);
  });
  return partes.join(', ');
}
/** Agrupamento Meli (planilha do catálogo) manda quando informado: Sim agrupa só com outros Sim do mesmo título Meli;
 *  Não fica sozinho; nulo mantém a família pelo nome operacional sem a variação. */
export function identidadeFamilia(p: ProdutoTitulo): string {
  if (p.agrupamento_meli === true) return `meli:${normalizar(tituloIndividual(p).titulo)}`;
  if (p.agrupamento_meli === false) return `produto:${p.sku}`;
  return nomeSemCor(p) || `produto:${p.sku}`;
}
export const AVISO_SIM_SOZINHO = 'Agrupamento = Sim, mas nenhum outro produto com este nome';
/** Não: o ML agrupa sozinho títulos iguais, então título coincidente com outro produto elegível bloqueia. */
export function bloqueiosAgrupamentoNao<T extends ProdutoTitulo>(produtos: T[], titulos: Map<string, string>): Map<string, string> {
  const porTitulo = new Map<string, T[]>();
  for (const p of produtos) { const t = normalizar(titulos.get(p.sku) ?? ''); if (t) porTitulo.set(t, [...(porTitulo.get(t) ?? []), p]); }
  const r = new Map<string, string>();
  for (const p of produtos) {
    if (p.agrupamento_meli !== false) continue;
    const outro = (porTitulo.get(normalizar(titulos.get(p.sku) ?? '')) ?? []).find(o => o.sku !== p.sku);
    if (outro) r.set(p.sku, `Agrupamento = Não, mas o nome é igual ao do produto ${(outro as T & { cod_cadastro?: string }).cod_cadastro ?? outro.sku}; diferencie o Nome Comercial - Meli`);
  }
  return r;
}

export function tituloIndividual(p: ProdutoTitulo): TituloResolvido {
  if (p.nome_comercial_ml?.trim()) return { titulo: p.nome_comercial_ml, origem: 'Meli', aviso: null };
  return { titulo: p.nome_operacional ?? '', origem: 'XPM-Bling', aviso: null };
}

export function titulosDosProdutos<T extends ProdutoTitulo>(produtos: T[], agrupar: boolean): Map<string, TituloResolvido> {
  if (!agrupar) return new Map(produtos.map(p => [p.sku, tituloIndividual(p)]));
  const familias = new Map<string, T[]>();
  for (const p of produtos) {
    const chave = JSON.stringify([p.categoria_path, identidadeFamilia(p)]);
    familias.set(chave, [...(familias.get(chave) ?? []), p]);
  }
  const resultado = new Map<string, TituloResolvido>();
  for (const cores of familias.values()) {
    if (cores.length === 1) { const t = tituloIndividual(cores[0]); resultado.set(cores[0].sku, cores[0].agrupamento_meli === true ? { ...t, aviso: AVISO_SIM_SOZINHO } : t); continue; }
    const meli = cores.map(p => p.nome_comercial_ml ?? '');
    const comum = (nomes: string[]) => nomes.every(n => !!n.trim() && n === nomes[0]);
    const comercial = cores.map(nomeSemCor);
    let titulo: string, origem: OrigemTitulo;
    if (comum(meli)) { titulo = meli[0]; origem = 'Meli'; }
    else { titulo = comercial[0]; origem = 'XPM-Bling'; }
    const divergente = meli.some(n => n.trim()) && !comum(meli);
    for (const p of cores) resultado.set(p.sku, { titulo, origem, aviso: divergente ? `nome Meli diferente entre as cores — usando ${origem}` : null });
  }
  return resultado;
}