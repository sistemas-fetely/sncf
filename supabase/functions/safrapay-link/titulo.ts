/** Regras exclusivas dos links de título; não alteram o caminho de pedido. */
export function opcoesLinkTitulo(tipo: string, pixNoLink: unknown, parcelas: unknown) {
  if (tipo !== "cartao" && tipo !== "pix") {
    return { erro: `Título não é de cartão ou PIX (${tipo}).`, status: 409 } as const;
  }
  if (tipo === "pix") {
    if (pixNoLink !== true) return { erro: "PIX por link desligado", status: 409, desligado: true } as const;
    return { ehPix: true, maxParcelas: 1, meio: "pix_link", meioPedido: "pix", tipos: ["Pix"] } as const;
  }
  if (parcelas == null) return { erro: "max_parcelas é obrigatório para link de título de cartão.", status: 400 } as const;
  const n = Number(parcelas);
  if (!Number.isInteger(n) || n < 1 || n > 12) return { erro: "max_parcelas deve ser inteiro entre 1 e 12.", status: 400 } as const;
  return { ehPix: false, maxParcelas: n, meio: "cartao_link", meioPedido: "cartao", tipos: ["Credit"] } as const;
}

export function reaproveitarLinkTitulo(
  link: { status: string; meio: string; expira_em: string | null; max_parcelas: number; valor: number },
  meio: string, parcelas: number, valor: number, forcar: boolean, agora: number,
) {
  return !forcar && link.meio === meio && link.status === "aberto" && !!link.expira_em
    && new Date(link.expira_em).getTime() > agora && Number(link.max_parcelas) === parcelas && Number(link.valor) === valor;
}

export function meiosLinkTitulo(dados: { paymentSupportedTypes?: unknown }): string[] | null {
  if (!Array.isArray(dados?.paymentSupportedTypes)) return null;
  const nomes = dados.paymentSupportedTypes.map((t) => String(typeof t === "string" ? t : (t?.name ?? t?.type ?? t?.value ?? t?.code ?? "")).trim()).filter(Boolean);
  return nomes.length ? nomes : null;
}