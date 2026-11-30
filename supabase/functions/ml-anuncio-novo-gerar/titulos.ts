// Same title resolution for preview, generation and origin counts. Family identity stays unchanged.
export interface ProdutoTitulo {
  sku: string; categoria_path: string; nome_comercial: string | null; nome_comercial_ml?: string | null;
  grupo: string | null; colecao: string | null; cor: string | null; cor_nome?: string | null;
  qtd_kit: number | null; tamanho_numero: string | null;
}
export type OrigemTitulo = 'Meli' | 'comercial' | 'editado';
export interface TituloResolvido { titulo: string; origem: OrigemTitulo; aviso: string | null; bloqueio?: string }
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/metallic/g, 'metalic');
export const tamanhoTitulo = (s: string) => Array.from(s).length;
export const bloqueioTitulo = (titulo: string): string | null => !titulo.trim() ? 'título vazio' : tamanhoTitulo(titulo.trim()) > 60 ? `nome comercial com ${tamanhoTitulo(titulo.trim())} caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo` : null;

export function tituloPadrao(p: ProdutoTitulo, agruparPorCor = false): string {
  const num = /N[ºo°]\s*\d+/i.exec(p.nome_comercial ?? '')?.[0]?.replace(/\s+/, ' ') ?? '';
  const partes = [p.grupo, p.colecao, agruparPorCor ? null : p.cor, num].filter(x => x && String(x).trim()).join(' ');
  const tam = (p.tamanho_numero ?? '').replace(/\s+/g, '');
  return [partes, tam, p.qtd_kit ? `${p.qtd_kit}un` : '', 'Fetély'].filter(Boolean).join(' - ');
}

/** Remove only whole comma-delimited color segments; measurements/quantities are never guessed away. */
export function nomeSemCor(p: ProdutoTitulo): string {
  const cores = [p.cor_nome, p.cor].filter((c): c is string => !!c?.trim()).map(normalizar);
  return (p.nome_comercial ?? '').split(',').filter((parte, i) => {
    if (i === 0) return true;
    const n = normalizar(parte);
    return !/^cor\s+\S/.test(n) && !cores.includes(n);
  }).map(parte => parte.trim()).join(', ');
}

export function tituloIndividual(p: ProdutoTitulo): TituloResolvido {
  if (p.nome_comercial_ml?.trim()) return { titulo: p.nome_comercial_ml, origem: 'Meli', aviso: null };
  return { titulo: p.nome_comercial ?? '', origem: 'comercial', aviso: null };
}

export function titulosDosProdutos<T extends ProdutoTitulo>(produtos: T[], agrupar: boolean): Map<string, TituloResolvido> {
  if (!agrupar) return new Map(produtos.map(p => [p.sku, tituloIndividual(p)]));
  const familias = new Map<string, T[]>();
  for (const p of produtos) {
    const chave = JSON.stringify([p.categoria_path, tituloPadrao(p, true)]);
    familias.set(chave, [...(familias.get(chave) ?? []), p]);
  }
  const resultado = new Map<string, TituloResolvido>();
  for (const cores of familias.values()) {
    if (cores.length === 1) { resultado.set(cores[0].sku, tituloIndividual(cores[0])); continue; }
    const meli = cores.map(p => p.nome_comercial_ml ?? '');
    const comum = (nomes: string[]) => nomes.every(n => !!n.trim() && n === nomes[0]);
    const comercial = cores.map(nomeSemCor);
    let titulo: string, origem: OrigemTitulo;
    if (comum(meli)) { titulo = meli[0]; origem = 'Meli'; }
    else if (comum(comercial)) { titulo = comercial[0]; origem = 'comercial'; }
    else { titulo = comercial[0]; origem = 'comercial'; }
    const divergente = meli.some(n => n.trim()) && !comum(meli);
    const bloqueio = !comum(meli) && !comum(comercial) ? "nomes comerciais diferentes entre as cores — preencha o 'Nome comercial Meli' comum na planilha do catálogo ou edite o título da família" : undefined;
    for (const p of cores) resultado.set(p.sku, { titulo, origem, aviso: divergente ? `nome Meli diferente entre as cores — usando ${origem}` : null, ...(bloqueio ? { bloqueio } : {}) });
  }
  return resultado;
}