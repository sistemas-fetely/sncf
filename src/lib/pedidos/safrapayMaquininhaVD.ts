/**
 * VD-MAQUININHA-CONCILIA-SAFRAPAY (05/12/2026). A regra vive no banco
 * (fn_vd_maquininha_avaliar / fn_vd_maquininha_safrapay_lista); aqui só agrupamos
 * as linhas devolvidas para a tela desenhar.
 */
export type SituacaoSafrapayVD = "sugestao" | "nsu_duplicado" | "valor_diverge" | "confirmavel" | "nsu_sem_venda";

export interface LinhaSafrapayVD {
  pedido_id: string;
  situacao: SituacaoSafrapayVD | string;
  motivo: string | null;
  nsu: string | null;
  data_hora: string | null;
  valor_bruto: number | null;
}

export interface SafrapayPedidoVD {
  sugestoes: LinhaSafrapayVD[];
  pendencia: LinhaSafrapayVD | null;
}

export function agruparSafrapayVD(linhas: LinhaSafrapayVD[]): Map<string, SafrapayPedidoVD> {
  const m = new Map<string, SafrapayPedidoVD>();
  for (const l of linhas) {
    const e = m.get(l.pedido_id) ?? { sugestoes: [], pendencia: null };
    if (l.situacao === "sugestao") e.sugestoes.push(l);
    else e.pendencia = l;
    m.set(l.pedido_id, e);
  }
  return m;
}

/** Selo da coluna Pagamento: só quando há venda Safrapay encontrada (sugestão ou NSU casado com pendência). */
export function seloSafrapayVD(e: SafrapayPedidoVD | undefined): { texto: string; tom: "info" | "atencao" } | null {
  if (!e) return null;
  if (e.pendencia && (e.pendencia.situacao === "nsu_duplicado" || e.pendencia.situacao === "valor_diverge")) {
    return { texto: "NSU na Safrapay com pendência", tom: "atencao" };
  }
  if (e.sugestoes.length > 0) return { texto: "pagamento encontrado na Safrapay", tom: "info" };
  return null;
}

export const soDigitosNsu = (s: string) => s.replace(/\D/g, "");
