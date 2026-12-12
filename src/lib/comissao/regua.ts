function percentual(valor: number | string): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(Number(valor));
}

/** Rótulo da faixa somente quando ela usa taxa fixa; null preserva a apresentação em p.p. */
export function rotuloTaxaFixa(taxa: number | string | null | undefined): string | null {
  if (taxa === null || taxa === undefined || taxa === "") return null;
  const valor = Number(taxa);
  if (!Number.isFinite(valor)) return null;
  return `taxa fixa ${percentual(valor)}%`;
}

export function rotuloFaixaDesconto(
  de: number | string,
  ate: number | string | null | undefined,
): string {
  return ate === null || ate === undefined
    ? `${percentual(de)}% ou mais`
    : `${percentual(de)}% a ${percentual(ate)}%`;
}
