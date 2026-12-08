export const norm = (valor: unknown) => String(valor ?? '').trim().toUpperCase();

export type ProdutoBase = {
  cod_cadastro: string;
  sku: string;
  codigo_externo: string | null;
  nome_comercial: string | null;
};

export type CardBase = {
  id?: string;
  bling_id: string | number;
  codigo: string | null;
  nome: string | null;
  ativo?: boolean | null;
  situacao_bling?: string | null;
};

export type DocumentoRef = {
  origem: 'SNCF' | 'Bling';
  tipo: 'Pedido' | 'NF';
  rotulo: string;
};

export type CardPlano = CardBase & {
  protegido: boolean;
  motivos: string[];
};

export type PlanoProduto = {
  produto: ProdutoBase;
  oficial: CardBase | null;
  duplicados: CardPlano[];
};

/** O oficial é o canônico quando ele está entre os ativos; senão, o card de código externo. */
export function planejarProduto(produto: ProdutoBase, cards: CardBase[], canonico: string | number | null): PlanoProduto {
  const ativos = cards.filter((c) => c.ativo === true && String(c.bling_id ?? '').trim());
  const porId = new Map(ativos.map((c) => [String(c.bling_id), c]));
  const oficial = (canonico != null ? porId.get(String(canonico)) : undefined)
    ?? ativos.find((c) => norm(c.codigo) === norm(produto.codigo_externo))
    ?? null;
  const duplicados = ativos.filter((c) => String(c.bling_id) !== String(oficial?.bling_id ?? '')).map((c) => {
    const motivos: string[] = [];
    if (canonico != null && String(c.bling_id) === String(canonico)) motivos.push('É o card canônico: nunca pode ser inativado.');
    if (norm(c.codigo) === norm(produto.codigo_externo)) motivos.push('O código é igual ao código externo do produto: este card nunca pode ser inativado.');
    if (!oficial) motivos.push('Não há card oficial ativo (canônico ou código externo); a escolha não é automática.');
    return { ...c, protegido: motivos.length > 0, motivos };
  });
  return { produto, oficial, duplicados };
}

export function documentoApontaParaCard(documento: { itens?: unknown }, card: Pick<CardBase, 'bling_id' | 'codigo'>): boolean {
  const itens = Array.isArray((documento as { itens?: unknown[] })?.itens) ? (documento as { itens: unknown[] }).itens : [];
  return itens.some((bruto) => {
    const item = (bruto ?? {}) as Record<string, unknown>;
    const produto = (item.produto ?? {}) as Record<string, unknown>;
    return String(produto.id ?? item.produto_id ?? '').trim() === String(card.bling_id)
      || (norm(item.codigo) !== '' && norm(item.codigo) === norm(card.codigo));
  });
}

/** Saldo ausente não é zero. Documento aberto e saldo diferente de zero sempre bloqueiam. */
export function avaliarDuplicado(card: CardPlano, atual: Record<string, unknown>, documentos: DocumentoRef[]) {
  const motivos = [...card.motivos];
  const situacao = norm(atual.situacao);
  const saldoBruto = (atual.estoque as Record<string, unknown> | undefined)?.saldoVirtualTotal;
  const saldo = typeof saldoBruto === 'number' && Number.isFinite(saldoBruto) ? saldoBruto : null;
  if (situacao !== 'A' && situacao !== 'I') motivos.push('A situação atual do card não foi confirmada como ativa no Bling.');
  if (saldo === null) motivos.push('Saldo virtual total ausente ou inválido no Bling.');
  else if (saldo !== 0) motivos.push(`Saldo no Bling: ${saldo} (exige zero).`);
  for (const doc of documentos) motivos.push(`${doc.tipo} ${doc.origem} em aberto/pendente: ${doc.rotulo}.`);
  return {
    saldo,
    situacao,
    ja_inativo: situacao === 'I',
    motivos,
    documentos,
    pode: !card.protegido && motivos.length === 0 && situacao !== 'I',
  };
}
