interface AcertoCiclo { id: string; status: string | null; nf_id: string | null }

/** Apenas um acerto ocupa o editor: rascunho ou confirmado aguardando NF. */
export function selecionarAcertoDoCiclo<T extends AcertoCiclo>(acertos: readonly T[]): T | null {
  return acertos.find(a => a.status === "rascunho")
    ?? acertos.find(a => a.status === "confirmado" && !a.nf_id)
    ?? null;
}