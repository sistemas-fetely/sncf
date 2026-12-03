// Margem de contribuição do pedido — espelho puro da regra de vw_pedido_rentabilidade.
// Parcela nula não soma, mas deixa o resultado incompleto. Nunca vira zero silencioso.

export interface PartesMargem {
  receita_produto: number | null;
  frete_cobrado: number | null;
  icms: number | null;
  cmv: number | null;
  frete_real: number | null;
  taxa_pagamento: number | null;
  comissao: number | null;
  /** comissão só é exigida quando se aplica (B2B com representante) */
  comissao_aplica?: boolean;
  /** frete do marketplace (ML): só vira frete real se não houver outro custo */
  frete_marketplace?: number | null;
}

export interface MargemPedido {
  receita: number;
  frete_real: number | null;
  margem: number;
  margem_pct: number | null;
  margem_frete: number | null;
  completo: boolean;
  faltando: string[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function calcularMargemPedido(p: PartesMargem): MargemPedido {
  const faltando: string[] = [];
  const freteReal = p.frete_real ?? (p.frete_marketplace && p.frete_marketplace > 0 ? p.frete_marketplace : null);
  if (p.receita_produto == null) faltando.push("receita");
  if (p.icms == null) faltando.push("icms");
  if (p.cmv == null) faltando.push("cmv");
  if (freteReal == null) faltando.push("frete_real");
  if (p.taxa_pagamento == null) faltando.push("taxa_pagamento");
  if (p.comissao_aplica && p.comissao == null) faltando.push("comissao");
  const v = (x: number | null | undefined) => (x == null ? 0 : Number(x));
  const receita = v(p.receita_produto) + v(p.frete_cobrado);
  const margem = r2(receita - v(p.icms) - v(p.cmv) - v(freteReal) - v(p.taxa_pagamento) - v(p.comissao));
  return {
    receita: r2(receita),
    frete_real: freteReal,
    margem,
    margem_pct: receita > 0 ? margem / receita : null,
    margem_frete: freteReal == null ? null : r2(v(p.frete_cobrado) - freteReal),
    completo: faltando.length === 0,
    faltando,
  };
}

export const ROTULO_PENDENCIA: Record<string, string> = {
  sem_nf: "Sem NF (receita pelos itens do pedido, sem ICMS)",
  sem_custo_produto: "Produto sem custo",
  frete_sem_custo: "Frete sem custo real",
  taxa_nao_apurada: "Taxa de pagamento não apurada",
  comissao_nao_apurada: "Comissão não apurada",
  nf_devolvida: "NF com devolução",
};

export const ROTULO_TAXA_FONTE: Record<string, string> = {
  mercado_pago: "Mercado Pago (líquido real)",
  marketplace: "Marketplace (repasse)",
  safrapay: "SafraPay (MDR real)",
  "safrapay+tabela": "SafraPay real + tabela",
  tabela: "Tabela SafraPay",
  parcial: "Parcial",
  sem_taxa: "Sem taxa",
  nao_apurado: "Não apurado",
};
