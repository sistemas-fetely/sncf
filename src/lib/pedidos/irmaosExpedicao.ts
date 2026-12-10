/**
 * DESPACHAR-JUNTO (10/12/2026): pedidos irmãos = mesma cliente, mesmo endereço e
 * mesmo CD (ou CD ainda a escolher). A regra mora em `vw_pedido_irmao_expedicao`;
 * aqui só se formata o que a view devolve.
 */
export interface IrmaoExpedicao {
  pedido_id: string;
  id_externo: string;
  estagio: string | null;
  etapa_mesa: string | null;
  cd_codigo: string | null;
  cd_escolhido: boolean;
  junto_com_guia_id: string | null;
}

export interface GrupoIrmaos {
  pedido_id: string;
  chave_grupo: string;
  qtd_irmaos: number;
  irmaos: IrmaoExpedicao[];
  junto_com_guia_id: string | null;
  junto_com_guia_externo: string | null;
}

/** Rótulo curto da situação do irmão: etapa da Mesa (rótulo do banco) ou estágio. */
export function situacaoIrmao(i: IrmaoExpedicao, rotulosEtapa?: Map<string, string>): string {
  if (i.etapa_mesa) return rotulosEtapa?.get(i.etapa_mesa) ?? i.etapa_mesa;
  return (i.estagio ?? "—").replace(/_/g, " ");
}

/** "Mesma cliente: +N (SHP-2007 · Embalagem)". */
export function rotuloMesmaCliente(g: GrupoIrmaos, rotulosEtapa?: Map<string, string>): string {
  const [primeiro] = g.irmaos;
  if (!primeiro) return "";
  return `Mesma cliente: +${g.irmaos.length} (${primeiro.id_externo} · ${situacaoIrmao(primeiro, rotulosEtapa)})`;
}

/** Irmãos que podem entrar na caixa agora: conferidos (na Embalagem) e fora de outro conjunto. */
export function irmaosProntosParaJunto(g: GrupoIrmaos | undefined): IrmaoExpedicao[] {
  return (g?.irmaos ?? []).filter((i) => i.etapa_mesa === "embalagem" && !i.junto_com_guia_id);
}

/** Irmãos que ainda estão atrás (aviso, sem trava: a equipe decide esperar ou seguir). */
export function irmaosAtras(g: GrupoIrmaos | undefined): IrmaoExpedicao[] {
  return (g?.irmaos ?? []).filter((i) => i.etapa_mesa !== "embalagem" && !i.junto_com_guia_id);
}

/** Irmãos que já vão na caixa deste pedido (ele é o guia). */
export function irmaosNaCaixa(g: GrupoIrmaos | undefined, pedidoId: string): IrmaoExpedicao[] {
  return (g?.irmaos ?? []).filter((i) => i.junto_com_guia_id === pedidoId);
}
