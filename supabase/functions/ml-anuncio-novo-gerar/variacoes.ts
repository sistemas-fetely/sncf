import { chaveFamilia, type CorFamilia } from './familias.ts';

export type FonteVariacao = 'cor_nome' | 'estampa' | 'cor' | 'cor_estampa';
export interface CamposVariacao { cor_nome: string | null; estampa: string | null; cor_ajustada: string | null }
export interface VariacaoResolvida { valor: string | null; fonte: FonteVariacao }
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');

/** Decide once for the entire family, before selection. Never mix sources among its members. */
export function variacoesPorFamilia<T extends Pick<CorFamilia, 'sku' | 'aba' | 'categoria_path' | 'titulo'> & CamposVariacao>(linhas: T[], agrupar = true): Map<string, VariacaoResolvida> {
  const familias = new Map<string, T[]>();
  for (const l of linhas) { const k = agrupar ? chaveFamilia(l) : l.sku; familias.set(k, [...(familias.get(k) ?? []), l]); }
  const resolvidas = new Map<string, VariacaoResolvida>();
  for (const cores of familias.values()) {
    const candidatos: { fonte: FonteVariacao; valores: (string | null)[] }[] = [
      { fonte: 'cor_nome', valores: cores.map(p => p.cor_nome?.trim() || null) },
      { fonte: 'estampa', valores: cores.map(p => p.estampa?.trim() || null) },
      { fonte: 'cor', valores: cores.map(p => p.cor_ajustada?.trim() || null) },
      { fonte: 'cor_estampa', valores: cores.map(p => p.cor_ajustada?.trim() && p.estampa?.trim() ? `${p.cor_ajustada.trim()} ${p.estampa.trim()}` : null) },
    ];
    const escolha = cores.length === 1 ? candidatos[0] : candidatos.find(c => c.valores.every(v => !!v) && new Set(c.valores.map(v => normalizar(v ?? ''))).size === cores.length) ?? candidatos[0];
    for (let i = 0; i < cores.length; i++) resolvidas.set(cores[i].sku, { valor: escolha.valores[i], fonte: escolha.fonte });
  }
  return resolvidas;
}