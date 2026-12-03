// Status de um documento de despesa esperado na competência (mesma regra do manifesto do pacote):
// mensal = precisa de documento vigente do próprio mês; contrato_vigente = basta um vigente até o mês.
export type TipoDespesa = { id: string; nome: string; pasta: string; periodicidade: string; local: string | null; ativo: boolean; conta_bancaria_id?: string | null; multiplos_arquivos?: boolean };
export type DocDespesa = { id: string; competencia: string; tipo_id: string | null; pasta: string; storage_path: string; nome_arquivo: string; descricao: string | null; enviado_por?: string; enviado_em?: string };
export type SemOcorrenciaDespesa = { tipo_id: string; competencia: string; declarado_por: string; declarado_em: string };

export function statusDocumentoEsperado(t: Pick<TipoDespesa, "id" | "periodicidade"> & { multiplos_arquivos?: boolean }, docs: DocDespesa[], competencia: string, semOcorrencia: SemOcorrenciaDespesa[] = []) {
  if (t.multiplos_arquivos) {
    // Vários arquivos vigentes no mês; "não houve no mês" só vale sem arquivo (arquivo prevalece).
    const arquivos = docs.filter((d) => d.tipo_id === t.id && d.competencia === competencia);
    const declaracao = arquivos.length ? null : semOcorrencia.find((s) => s.tipo_id === t.id && s.competencia === competencia) ?? null;
    return { enviado: arquivos.length > 0 || !!declaracao, documento: arquivos[0] ?? null, arquivos, semOcorrencia: declaracao };
  }
  const doTipo = docs.filter((d) => d.tipo_id === t.id && d.competencia <= competencia).sort((a, b) => b.competencia.localeCompare(a.competencia));
  const documento = t.periodicidade === "contrato_vigente" ? doTipo[0] ?? null : doTipo.find((d) => d.competencia === competencia) ?? null;
  return { enviado: !!documento, documento, arquivos: documento ? [documento] : [], semOcorrencia: null as SemOcorrenciaDespesa | null };
}

export const faltantesDespesa = (tipos: (TipoDespesa & { enviado: boolean })[]) => tipos.filter((t) => t.ativo && !t.enviado);
