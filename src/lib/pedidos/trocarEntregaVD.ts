/**
 * VD-TROCAR-ENTREGA-SNCF: leitura da tela para a porta `vd_trocar_entrega`.
 * O banco decide janela, frete e total; aqui só se monta o formulário e se evita mandar pedido incompleto.
 */
export interface ModoEntregaVD { modo: string; modal_codigo: string; nome: string; sem_despacho: boolean }
export interface EnderecoVD { cep?: string | null; logradouro?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null }

/** Balcão é venda na hora (FOP/evento): nunca é destino de troca de entrega. */
export function modosTrocaEntrega(modos: ModoEntregaVD[]): ModoEntregaVD[] {
  return modos.filter((m) => m.modo !== "balcao");
}

export const soDigitosCep = (s?: string | null) => (s ?? "").replace(/\D/g, "");

export function enderecoCompleto(e: EnderecoVD | null | undefined): boolean {
  return !!e && soDigitosCep(e.cep).length === 8 && !!e.logradouro?.trim() && !!e.cidade?.trim() && !!e.uf?.trim();
}

export function motivoTrocaEntregaOk(motivo: string): boolean {
  return motivo.trim().length >= 5;
}

export function podeConfirmarTrocaEntrega(a: { modo: ModoEntregaVD | null; modoAtual: string | null; motivo: string; endereco: EnderecoVD | null; simulacaoOk: boolean }): boolean {
  if (!a.modo || !a.simulacaoOk || !motivoTrocaEntregaOk(a.motivo)) return false;
  if (a.modo.sem_despacho) return a.modo.modo !== a.modoAtual;
  return enderecoCompleto(a.endereco);
}

/** Endereço só vai ao banco quando a pessoa mexeu; senão o banco deduz do cadastro do cliente. */
export function enderecoParaGravar(modo: ModoEntregaVD | null, endereco: EnderecoVD | null, editado: boolean): EnderecoVD | null {
  if (!modo || modo.sem_despacho || !editado || !endereco) return null;
  return { ...endereco, cep: soDigitosCep(endereco.cep) };
}
