// FRETE-FETELY-PARAMETROS: apresentação dos anéis e setores. Preço/custo vivem no banco (frete_fetely_anel).

export type SetorFreteFetely = { id: string; cep_ini: number; cep_fim: number; faixa: string; anel_id: string | null };

/** Margem do anel = preço ao cliente − custo estimado; negativa = cada entrega dá prejuízo. */
export function margemAnel(preco: number, custo: number): { valor: number; negativa: boolean } {
  const valor = Math.round((preco - custo) * 100) / 100;
  return { valor, negativa: valor < 0 };
}

/** CEP guardado como inteiro (zeros à esquerda somem) → 00000-000. */
export function formatarCep(cep: number): string {
  const s = String(cep).padStart(8, "0");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Nome do setor a partir da faixa ("Anel 1 · até 10 km · setor 011" → "011"). */
export function setorDaFaixa(faixa: string): string {
  return faixa.match(/setor (.*)$/)?.[1] ?? faixa;
}

/** Filtro por anel e busca por CEP: com 8 dígitos, o setor que cobre o CEP; com menos, prefixo do início da faixa. */
export function filtrarSetores(setores: SetorFreteFetely[], f: { anel: string; busca: string }): SetorFreteFetely[] {
  const dig = f.busca.replace(/\D/g, "");
  return setores.filter((s) => {
    if (f.anel && s.anel_id !== f.anel) return false;
    if (!dig) return true;
    if (dig.length === 8) { const n = Number(dig); return n >= s.cep_ini && n <= s.cep_fim; }
    return String(s.cep_ini).padStart(8, "0").startsWith(dig) || String(s.cep_fim).padStart(8, "0").startsWith(dig);
  });
}
