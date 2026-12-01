// REENVIO-B2C: regras de tela do reenvio de devolução. O banco protege o estado (fn_devolucao_reenvio_exigir_pronta);
// aqui só se decide o que a gaveta oferece, a partir da etapa calculada em vw_devolucao_reenvio.
export type EnderecoReenvio = { logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; cep: string };

export const ENDERECO_VAZIO: EnderecoReenvio = { logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", cep: "" };

export function validarEnderecoReenvio(e: EnderecoReenvio): string | null {
  if (!e.logradouro.trim() || !e.numero.trim() || !e.bairro.trim() || !e.cidade.trim()) return "Preencha logradouro, número, bairro e cidade.";
  if (e.cep.replace(/\D/g, "").length !== 8) return "CEP precisa ter 8 dígitos.";
  if (!/^[A-Za-z]{2}$/.test(e.uf.trim())) return "UF precisa ter 2 letras.";
  return null;
}

/** Endereço pode ser editado enquanto não existe NF de reenvio (gerando, rascunho ou autorizada). */
export function podeEditarEnderecoReenvio(nfSubStatus: string | null | undefined): boolean {
  return !["gerando", "rascunho", "autorizada"].includes(nfSubStatus ?? "");
}

/** O botão "Gerar NF de reenvio" aparece só quando a etapa está pronta ou após erro na geração. */
export function podeGerarNfReenvio(etapa: string | null | undefined): boolean {
  return etapa === "pronto_gerar_nf" || etapa === "nf_erro";
}

/** Admin pode forçar só quando falta a conferência física. */
export function podeForcarReenvio(etapa: string | null | undefined, ehAdmin: boolean): boolean {
  return ehAdmin && etapa === "aguardando_conferencia";
}
