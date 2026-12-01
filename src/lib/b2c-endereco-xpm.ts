export const CAMPOS_ENDERECO_XPM = ["logradouro", "numero", "complemento", "bairro", "cep", "cidade", "uf"] as const;
export type CampoEnderecoXpm = typeof CAMPOS_ENDERECO_XPM[number];
export type EnderecoXpm = Record<CampoEnderecoXpm, string>;

export function enderecoXpmDaLinha(linha: Partial<Record<`end_${CampoEnderecoXpm}`, string | null>>): EnderecoXpm {
  return Object.fromEntries(CAMPOS_ENDERECO_XPM.map(campo => [campo, linha[`end_${campo}`] ?? ""])) as EnderecoXpm;
}

/** Preserve the operator's text; the RPC alone normalizes CEP and validates XPM. */
export function alteracoesEnderecoXpm(antes: EnderecoXpm, depois: EnderecoXpm): Partial<EnderecoXpm> {
  return Object.fromEntries(CAMPOS_ENDERECO_XPM.filter(campo => antes[campo] !== depois[campo]).map(campo => [campo, depois[campo]]));
}