import { tituloComissaoPago } from "./pagamento";

export type ResponsavelComissao = "representante" | "adm" | "financeiro" | "sistema";
export type AcaoComissao = "enviar_email" | "reenviar_email" | "vincular_contraparte" | "decidir_documento" | "gerar_titulo" | "pagar" | "nenhuma";
export interface LinhaFilaComissao {
  extrato_id: string; vendedor_id: string; representante: string | null;
  competencia: string; competencia_apuracao: string; valor_total: number;
  fase: string; fase_rotulo: string; fase_ordem: number; prazo: string | null;
  dias_atraso: number; pendencia: string; responsavel: ResponsavelComissao;
  acao: AcaoComissao; tem_contraparte: boolean; documento_status: string | null;
  cpr_id: string | null; cpr_status: string | null; rota_detalhe: string;
}
export function filtrarOrdenarFila(linhas: LinhaFilaComissao[], resp = ""): LinhaFilaComissao[] {
  return linhas.filter(l => !tituloComissaoPago(l.cpr_status) && (!["representante", "adm", "financeiro", "sistema"].includes(resp) || l.responsavel === resp))
    .sort((a, b) => b.dias_atraso - a.dias_atraso || a.fase_ordem - b.fase_ordem || (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999") || a.extrato_id.localeCompare(b.extrato_id));
}
export function resumoFila(linhas: LinhaFilaComissao[]) {
  const porResponsavel = { representante: 0, adm: 0, financeiro: 0, sistema: 0 };
  let aPagar = 0, vencido = 0;
  for (const l of linhas) {
    if (tituloComissaoPago(l.cpr_status)) continue;
    porResponsavel[l.responsavel]++;
    const centavos = Math.round(Number(l.valor_total) * 100);
    if (l.fase_ordem >= 4 && l.fase_ordem <= 6) aPagar += centavos;
    if (l.dias_atraso > 0) vencido += centavos;
  }
  return { porResponsavel, aPagar: aPagar / 100, vencido: vencido / 100 };
}