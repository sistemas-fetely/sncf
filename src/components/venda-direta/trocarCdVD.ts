export interface PedidoTrocaCdVD {
  id: string;
  id_externo: string | null;
  estagio: string | null;
  nf_numero: string | number | null;
  cancelado_em: string | null;
  modal: string | null;
}

export const exigeTransportadoraVD = (modal: string | null) => modal === "retirada" || modal === "balcao";

export const podeConfirmarTrocaCdVD = (centro: string, motivo: string, modal: string | null, transportadora: string) =>
  !!centro && motivo.trim().length >= 3 && (!exigeTransportadoraVD(modal) || !!transportadora);

export function argsTrocaCdVD(pedidoId: string, centro: string, motivo: string, transportadora: string, parametros: {
  frete_tipo?: string | null;
  frete_estimado?: number | null;
  servico?: string | null;
} = {}) {
  return {
    p_pedido_id: pedidoId,
    p_centro_codigo: centro,
    p_motivo: motivo.trim(),
    p_parametros: {
      transportadora_id: transportadora || null,
      frete_tipo: parametros.frete_tipo ?? null,
      frete_estimado: parametros.frete_estimado ?? null,
      servico: parametros.servico ?? null,
    },
  };
}