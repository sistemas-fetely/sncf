import { precoClienteCorreios, type ServicoCorreios } from "./correiosEntrega";

export interface CotacaoServico {
  codigo: string; servico: string; preco: number | null; prazo_dias: number | null;
  erro: string | null; data_prevista?: string | null; data_postagem?: string | null; expresso?: boolean;
}
export function opcoesCorreiosVd(servicos: ServicoCorreios[], cotacoes: CotacaoServico[], p: { acrescimo_pct: number; acrescimo_rs: number; gratis_no_mais_barato: boolean }, tabela?: { disponivel: boolean; preco: number | null; faixa: string | null; motivo: string | null }) {
  const normais = servicos.filter((s) => !s.expresso).map((s) => cotacoes.find((c) => c.codigo === s.codigo_servico)?.preco).filter((v): v is number => v != null);
  const menor = normais.length ? Math.min(...normais) : null;
  return servicos.flatMap((s) => {
    const c = cotacoes.find((c) => c.codigo === s.codigo_servico);
    if (c?.erro && /PRZ-008|ERP-006/.test(c.erro)) return [];
    // Expressos nunca têm tabela ou opção sem preço/cobertura.
    if (s.expresso && (c?.preco == null || c.erro)) return [];
    const base = { modal: s.modo, rotulo: `Correios ${s.rotulo}`, expresso: s.expresso, data_prevista: c?.data_prevista ?? null, data_postagem: c?.data_postagem ?? null };
    if (c?.preco != null && !c.erro) return [{ ...base, disponivel: true, preco_base: c.preco, ...precoClienteCorreios(c.preco, s.expresso, menor, p), prazo_dias: c.prazo_dias, faixa: null, motivo: null }];
    if (!s.expresso && s.modo === "sedex" && tabela?.disponivel && tabela.preco != null) return [{ ...base, disponivel: true, preco_base: Number(tabela.preco), cobrado: Number(tabela.preco), gratis: false, prazo_dias: null, faixa: tabela.faixa, motivo: "Preço de tabela (plano B)" }];
    return [{ ...base, disponivel: false, preco_base: null, cobrado: null, gratis: false, prazo_dias: null, faixa: null, motivo: c?.erro ?? tabela?.motivo ?? "Sem cotação para este CEP" }];
  });
}