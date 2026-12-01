// Informational only: never changes family identity, titles, variations or eligibility.
const normalizarCor = (s: string) => s.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');

export function avisoCor(p: { nome_comercial: string | null; cor_nome?: string | null }): string | null {
  const corNoNome = /,\s*cor\s+([^(),]+?)\s*\(/i.exec(p.nome_comercial ?? '')?.[1]?.trim();
  if (!corNoNome || normalizarCor(corNoNome) === normalizarCor(p.cor_nome ?? '')) return null;
  return `Cor (Nome) '${p.cor_nome ?? ''}' não bate com a cor do nome '${corNoNome}' — vai nascer fora do grupo`;
}