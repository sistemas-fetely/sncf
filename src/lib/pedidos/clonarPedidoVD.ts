/**
 * VD-CLONAR-PEDIDO (09/12/2026): regras puras da tela para clonar um pedido B2C como Venda Direta
 * e para a troca cobrado ↔ bonificação na edição. O banco continua o juiz (criar_pedido_venda_direta,
 * vd_trocar_meio_pagamento); aqui só se prepara o formulário e a ordem das chamadas.
 */
import { meioSelecionavelVD, type PagamentoVD } from "./meioVD";

export interface ItemOrigemClone { sku?: string | null; quantidade?: number | string | null; descricao?: string | null }
export interface ProdutoClone { sku: string; nome_completo: string | null; preco_varejo: number | null; ativo: boolean | null }
export interface ItemClone { sku: string; nome: string | null; preco: number; quantidade: number }
export interface EnderecoClone { cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string }

/** Itens do clone: sku + quantidade da origem, nome/preço sempre do catálogo atual; sem cadastro ativo ou sem preço de varejo fica de fora. */
export function itensDoClone(origem: ItemOrigemClone[] | null | undefined, produtos: ProdutoClone[]): { itens: ItemClone[]; foraDoCatalogo: string[] } {
  const cat = new Map(produtos.map((p) => [p.sku, p]));
  const itens: ItemClone[] = [];
  const fora: string[] = [];
  for (const o of origem ?? []) {
    const sku = String(o.sku ?? "").trim();
    const q = Math.round(Number(o.quantidade ?? 0));
    if (!sku || !(q > 0)) continue;
    const p = cat.get(sku);
    if (!p || !p.ativo || !(Number(p.preco_varejo ?? 0) > 0)) { if (!fora.includes(sku)) fora.push(sku); continue; }
    const ex = itens.find((i) => i.sku === sku);
    if (ex) ex.quantidade += q;
    else itens.push({ sku, nome: p.nome_completo, preco: Number(p.preco_varejo), quantidade: q });
  }
  return { itens, foraDoCatalogo: fora };
}

/** Endereço de entrega da origem (só quando tem CEP de 8 dígitos). */
export function enderecoDoClone(ee: Record<string, unknown> | null | undefined): EnderecoClone | null {
  const s = (k: string) => (ee && ee[k] != null ? String(ee[k]) : "");
  const cep = s("cep").replace(/\D/g, "");
  if (cep.length !== 8) return null;
  return { cep, logradouro: s("logradouro"), numero: s("numero"), complemento: s("complemento"), bairro: s("bairro"), cidade: s("cidade"), uf: s("uf").toUpperCase() };
}

/** Pagamento gravado do pedido como opção do formulário (bonificação e sócio não viram cartão). */
export function pagamentoDoPedidoVD(p: string | null | undefined): PagamentoVD {
  if (p === "bonificacao" || p === "conta_corrente_socio") return p;
  return meioSelecionavelVD(p);
}

/**
 * Ordem das gravações na edição quando a troca envolve bonificação:
 * - cobrado → bonificação: troca o meio primeiro (mata o portão) e depois grava itens/entrega já sem cobrança;
 * - bonificação → cobrado: grava itens/entrega primeiro (cotação nova fica no pedido) e depois troca o meio, que remonta o portão.
 * Sem bonificação na troca: o fluxo atual (vd_editar_pedido com p_meio) segue sozinho.
 */
export type OrdemTrocaBonificacao = "trocar_depois_editar" | "editar_depois_trocar" | null;
export function ordemTrocaBonificacao(original: PagamentoVD, novo: PagamentoVD): OrdemTrocaBonificacao {
  if (original === novo) return null;
  if (novo === "bonificacao") return "trocar_depois_editar";
  if (original === "bonificacao") return "editar_depois_trocar";
  return null;
}

/** Valor dos itens na bonificação: varejo com o desconto da natureza, arredondado por unidade (mesma conta do banco). */
export function valorItensBonificacao(itens: { preco: number; quantidade: number }[], descontoPct: number): number {
  const f = 1 - (Number(descontoPct) || 0) / 100;
  return Math.round(itens.reduce((s, i) => s + Math.round(i.preco * f * 100) / 100 * i.quantidade, 0) * 100) / 100;
}
