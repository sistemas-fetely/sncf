// Linha do manifesto para documento esperado com vários arquivos por mês (ex.: CC-e).
export const ROTULO_PASTA_MULTIPLO: Record<string, string> = { cce: "Cartas de correção (CC-e)" };
export type SemOcorrencia = { declarado_por_nome: string | null; declarado_em: string } | null | undefined;
export type LinhaMultiplo = { rotulo: string; estado: "arquivos" | "sem_ocorrencia" | "faltante"; arquivos: number; declarado_por?: string | null; declarado_em?: string; texto: string };

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function linhaDocumentoMultiplo(tipo: { nome: string; pasta: string }, arquivos: number, sem: SemOcorrencia): LinhaMultiplo {
  const rotulo = ROTULO_PASTA_MULTIPLO[tipo.pasta] ?? tipo.nome;
  if (arquivos > 0) return { rotulo, estado: "arquivos", arquivos, texto: `${rotulo}: ${arquivos} arquivo${arquivos === 1 ? "" : "s"}` };
  if (sem) {
    const quem = sem.declarado_por_nome || "usuário";
    return { rotulo, estado: "sem_ocorrencia", arquivos: 0, declarado_por: sem.declarado_por_nome, declarado_em: sem.declarado_em, texto: `${rotulo}: não houve no mês (declarado por ${quem} em ${ddmm(sem.declarado_em)})` };
  }
  return { rotulo, estado: "faltante", arquivos: 0, texto: `${rotulo}: faltante` };
}
