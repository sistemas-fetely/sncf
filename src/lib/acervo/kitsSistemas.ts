export const CAMPOS_KIT = ['nome', 'preco', 'ativo', 'composicao'] as const;
export type CampoKit = typeof CAMPOS_KIT[number];
export type CelulaKit = { campo: CampoKit; de: unknown; para: unknown };
export type SituacaoKit = { sku: string | null; kit_variant_id?: string; variante?: string | null; product_id?: string; nome: string; preco: number | null; ativo: boolean; falta_criar: boolean; componentes: { sku: string; quantidade: number; bling_id?: number }[]; bloqueios: string[]; bloqueios_acao?: string[]; celulas: CelulaKit[]; erro?: string | null; lido_em?: string | null };
export const idKit = (k: SituacaoKit) => k.sku ?? k.kit_variant_id!;
export const bloqueiosKit = (k: SituacaoKit) => k.bloqueios_acao ?? k.bloqueios;
export function contarSituacoes(kits: SituacaoKit[]) {
  return { faltam: kits.filter(k => k.falta_criar).length, divergentes: kits.filter(k => !k.falta_criar && k.celulas.length > 0).length };
}
export function recortarKits(kits: SituacaoKit[], visao: string, busca: string) {
  const q = busca.trim().toLocaleLowerCase('pt-BR');
  return kits.filter(k => visao === 'criar' ? k.falta_criar : !k.falta_criar && k.celulas.length > 0)
    .filter(k => !q || `${k.sku ?? ''} ${k.nome}`.toLocaleLowerCase('pt-BR').includes(q));
}
export function camposSelecionados(k: SituacaoKit, selecionadas: ReadonlySet<string>) {
  return k.celulas.filter(c => selecionadas.has(`${idKit(k)}:${c.campo}`)).map(c => c.campo);
}
const semAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[’‘]/g,"'");
/** Só reaproveita equivalências comprovadas pelos códigos existentes; coleção desconhecida pede edição humana. */
export function proporCodigoKit(nome: string, variante: string | null, existentes: { sku: string; nome: string | null }[]) {
  const texto = semAcentos(nome);
  const nivel = texto.match(/\b(BASIC|STANDARD|LUXURY|FETELY)\b/)?.[1];
  if (!nivel) return '';
  const referencias = existentes.map(k => {
    const n = semAcentos(k.nome ?? '');
    const inicioNivel = n.search(/\b(BASIC|STANDARD|LUXURY|FETELY)\b/);
    const prefixo = inicioNivel < 0 ? '' : n.slice(0,inicioNivel).replace(/[\s-]+$/,'');
    const partes = k.sku.split('.');
    const i = partes.findIndex(p => ['BASIC','STANDARD','LUXURY','FETELY'].includes(p));
    return { prefixo, base: i > 1 ? partes.slice(0,i).join('.') : '' };
  }).filter(r => r.prefixo && r.base && texto.startsWith(r.prefixo)).sort((a,b)=>b.prefixo.length-a.prefixo.length);
  const melhor = referencias[0];
  if (!melhor || new Set(referencias.filter(r=>r.prefixo===melhor.prefixo).map(r=>r.base)).size!==1) return '';
  const tamanho = (variante ?? '').match(/\b(23|30)\b/)?.[1];
  return `${melhor.base}.${nivel}${tamanho ? `.${tamanho}` : ''}`;
}
export function resumirResultados(resultados: { status: string; sem_mudanca_celulas?: number }[]) {
  return { criados: resultados.filter(r=>r.status==='criado'||r.status==='captado').length, aplicados: resultados.filter(r=>r.status==='aplicado').length,
    semMudanca: resultados.filter(r=>r.status==='sem_mudanca').reduce((n,r)=>n+(r.sem_mudanca_celulas??1),0), recusados: resultados.filter(r=>r.status==='recusado'||r.status==='bloqueado').length, erros: resultados.filter(r=>r.status==='erro').length };
}
