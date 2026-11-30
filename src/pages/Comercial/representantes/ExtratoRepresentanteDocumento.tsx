import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { hojeISO } from "@/lib/data";
import { formatError } from "@/lib/format-error";
import { fmtBRL, fmtCompetencia, fmtData } from "../comissoes/fmt";
import { extratoComissaoPago } from "../comissoes/pagamento";
import { lerTudo, type Linha } from "./dados";
import { agendaRecebiveis, ajustesDoExtrato, baseDaLiberacao, liberacoesEmExtratos, pagamentosDoExtrato, parcelaAReceber, vendasDoMes, totaisVendas, taxaDaNota, rotuloTaxas, saldosAnterioresDoExtrato, mmAaaa, somarMeses, competenciaApurada } from "./extratoMensal";
import type { ExtratoFechadoDoRepresentante } from "./extratoCompetencias";
import { datasDaCompetencia } from "./cicloMensal";
import {
  competenciaFechada, dataDoFechamento, extratoDaCompetencia, lerExtratosDoRepresentante, opcoesCompetencia,
} from "./extratoCompetencias";

const EMPRESA = "Fetély Comércio Importação e Exportação Ltda · CNPJ 63.591.078/0001-48";
const RE_COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Rótulo do seletor: a chave é a competência de pagamento; o texto é o mês apurado. */
function rotuloCompetencia(competencia: string) {
  return fmtCompetencia(competenciaApurada(competencia));
}

function numero(v: unknown) {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function RodapeMensal() {
  return <footer className="rodape-mensal mt-6 border-t border-border pt-3 text-[7pt] leading-relaxed text-muted-foreground"><p>{EMPRESA}</p></footer>;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesNome = (ym: string) => MESES[Number(ym.slice(5, 7)) - 1] ?? "";
const mesCurto = (ym: string) => `${mesNome(ym).slice(0, 3)}/${ym.slice(2, 4)}`;
const ddmm = (d: unknown) => d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}` : "—";
const pct = (v: number) => `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(v)}%`;

function Cartao({ rotulo, valor, sub, alerta }: { rotulo: string; valor: string; sub?: string; alerta?: boolean }) {
  return <div className="rounded-md bg-muted px-3 py-2.5">
    <div className="text-[7pt] text-muted-foreground">{rotulo}</div>
    <div className={`mt-1 text-[13pt] font-medium tabular-nums leading-tight ${alerta ? "text-destructive" : ""}`}>{valor}</div>
    <div className="mt-0.5 min-h-[9pt] text-[6.5pt] text-muted-foreground">{sub ?? ""}</div>
  </div>;
}

function DocumentoMensal({ competencia, representante, extrato, extratos, parcelas, complementos, pagamentos, kpis, anteriores, pagamentoExtrato }: {
  competencia: string; representante: Linha; extrato?: ExtratoFechadoDoRepresentante; extratos: Linha[]; parcelas: Linha[]; complementos: Linha[]; pagamentos: Linha[]; kpis: Linha[]; anteriores: Linha[]; pagamentoExtrato?: Linha;
}) {
  const saldos = saldosAnterioresDoExtrato(Array.isArray(extrato?.detalhe) ? extrato.detalhe : []);
  const pago = extratoComissaoPago(pagamentoExtrato);
  const situacaoPagamento = pago ? (pagamentoExtrato?.pago_em ? `Pago em ${fmtData(pagamentoExtrato.pago_em)}` : "Pago") : `Pagamento até ${fmtData(extrato?.pagar_ate ?? datasDaCompetencia(competencia).pagar_ate)}`;
  const transportadoPara = extrato?.transportado_para_extrato_id
    ? extratos.find(e => e.id === extrato.transportado_para_extrato_id)?.competencia_apuracao ?? null : null;
  const fechadaSemExtrato = !extrato && competenciaFechada(competencia);
  const ajustes = ajustesDoExtrato(Array.isArray(extrato?.detalhe) ? extrato.detalhe : []);
  const clientePorPedido = new Map(parcelas.map(p => [String(p.pedido), p.cliente]));
  const agenda = agendaRecebiveis(parcelas, complementos, extratos, competencia, { incluirVencidas: true });
  const totalAgenda = agenda.reduce((t, m) => t + m.total, 0);
  const mesVendas = somarMeses(competencia, -1);
  const vendas = vendasDoMes(parcelas, mesVendas);
  const totalVendas = totaisVendas(vendas);
  const kMes = kpis.find(k => String(k.competencia).slice(0, 7) === mesVendas) ?? {};
  const ano = kpis.filter(k => String(k.competencia).slice(0, 4) === mesVendas.slice(0, 4) && String(k.competencia).slice(0, 7) <= mesVendas);
  const soma = (c: string) => ano.reduce((t, k) => t + numero(k[c]), 0);
  const linhasPagas = [
    ...pagamentos.map(p => ({ k: String(p.liberacao_id), cliente: p.cliente, pedido: p.pedido, parcela: `${p.numero_parcela}/${p.total_parcelas}`, liquidadoEm: ddmm(p.pago_em ?? p.data_liquidacao), base: fmtBRL(baseDaLiberacao(p)), taxa: rotuloTaxas(p.taxas_linhas), valor: numero(p.valor_liberado) })),
    ...ajustes.map((a, i) => ({ k: String(a.liberacao_id ?? a.estorno_id ?? i), cliente: a.cliente ?? clientePorPedido.get(String(a.pedido)), pedido: a.pedido, parcela: a.tipo === "estorno" ? "estorno" : "complemento", liquidadoEm: "—", base: "—", taxa: "—", valor: numero(a.valor) })),
    ...saldos.map(sa => ({ k: `saldo-${sa.k}`, cliente: sa.rotulo, pedido: null, parcela: sa.motivo ?? "—", liquidadoEm: "—", base: "—", taxa: "—", valor: sa.valor })),
  ];
  return <section className="pagina-a4 pagina-mensal bg-card text-card-foreground">
    <header className="flex items-start justify-between gap-4 border-b border-border pb-4">
      <div>
        <div className="font-display text-[20pt] font-medium leading-none text-gold">FETÉLY</div>
        <h1 className="mt-3 text-[22pt] font-medium leading-tight">{representante.representante}</h1>
        <p className="mt-1 text-[9pt] text-muted-foreground">Extrato de comissão · Competência {mmAaaa(extrato?.competencia_apuracao ?? competenciaApurada(competencia))} · {situacaoPagamento}</p>
      </div>
      <div className="text-right">
        <div className="text-[8pt] text-muted-foreground">Comissão a receber em {mesNome(competencia)}</div>
        {extrato ? <><div className="mt-1 text-[26pt] font-medium tabular-nums leading-tight">{fmtBRL(numero(extrato.valor_total))}</div><div className="text-[9pt]">{pago ? situacaoPagamento : `até ${fmtData(extrato.pagar_ate)}`}</div></>
          : fechadaSemExtrato ? <div className="mt-1 text-[26pt] font-medium tabular-nums leading-tight">{fmtBRL(0)}</div>
          : <div className="mt-1 text-[9pt] text-muted-foreground">Prévia · fechamento em {dataDoFechamento(competencia)}</div>}
        <p className="mt-1 text-[8pt] text-muted-foreground">Títulos liquidados em {mesNome(mesVendas)}</p>
      </div>
    </header>
    <section className="bloco-mensal mt-5">
      <div className="grid grid-cols-4 gap-2">
        <Cartao rotulo={`Vendido em ${mesNome(mesVendas)}`} valor={fmtBRL(totalVendas.base)} sub={`${numero(kMes.pedidos)} pedidos · ${numero(kMes.clientes)} clientes`}/>
        <Cartao rotulo="Comissão gerada" valor={fmtBRL(totalVendas.comissao)} sub={`taxa média ${pct(numero(kMes.taxa_media_pct))}`}/>
        <Cartao rotulo="Desconto médio" valor={pct(numero(kMes.desconto_medio_pct))} sub={numero(kMes.desconto_medio_pct) < 5 ? "sem redução de taxa" : ""}/>
        <Cartao rotulo="A receber" valor={fmtBRL(totalAgenda)} sub={agenda.length ? `${mesCurto(agenda[0].mes)} a ${mesCurto(agenda[agenda.length - 1].mes)}` : ""}/>
      </div>
      <p className="mt-2 text-[7pt] text-muted-foreground">Acumulado {mesVendas.slice(0, 4)} · vendido {fmtBRL(soma("vendido"))} · comissão {fmtBRL(soma("comissao_gerada"))} · {soma("pedidos")} pedidos</p>
      <p className="mt-1 text-[7pt] text-muted-foreground">Comissão gerada é apurada na emissão da NF e vira pagamento conforme o cliente liquida cada parcela.</p>
    </section>
    {vendas.length > 0 && <section className="bloco-mensal mt-6">
      <h2 className="text-[11pt] font-medium">Vendas de {mesNome(mesVendas)}</h2>
      <table className="tabela-mensal mt-2 w-full table-fixed border-collapse text-[8pt]">
        <colgroup><col className="w-[25%]"/><col className="w-[12%]"/><col className="w-[10%]"/><col className="w-[10%]"/><col className="w-[16%]"/><col className="w-[12%]"/><col className="w-[15%]"/></colgroup>
        <thead><tr><th>Cliente</th><th>Pedido</th><th>NF</th><th>Emissão</th><th className="text-right">Base</th><th className="text-right">Taxa</th><th className="text-right">Comissão</th></tr></thead>
        <tbody>{vendas.map(n => <tr key={String(n.apuracao_id)}><td className="truncate" title={n.cliente || undefined}>{n.cliente || "—"}</td><td>{n.pedido || "—"}</td><td>{n.nf || "—"}</td><td className="tabular-nums">{ddmm(n.nf_emissao)}</td><td className="text-right tabular-nums">{fmtBRL(numero(n.base_comissionavel))}</td><td className="text-right tabular-nums">{taxaDaNota(n)}</td><td className="text-right tabular-nums">{fmtBRL(numero(n.comissao_da_nota))}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>Total</td><td className="text-right tabular-nums">{fmtBRL(totalVendas.base)}</td><td/><td className="text-right tabular-nums">{fmtBRL(totalVendas.comissao)}</td></tr></tfoot>
      </table>
    </section>}
    {extrato?.transportado_para_extrato_id && <div className="bloco-mensal mt-5 rounded-md border border-border bg-muted px-3 py-2 text-[9pt] text-muted-foreground">
      Valor transportado para o extrato de {transportadoPara ? mmAaaa(transportadoPara) : "competência seguinte"}.
    </div>}
    {extrato && linhasPagas.length > 0 && <section className="bloco-mensal mt-6">
      <h2 className="text-[11pt] font-medium">Comissão a receber em {mesNome(competencia)} — títulos liquidados em {mesNome(mesVendas)}</h2>
      <p className="mt-1 text-[8pt] text-muted-foreground">{situacaoPagamento}</p>
      <table className="tabela-mensal mt-2 w-full table-fixed border-collapse text-[8pt]">
        <colgroup><col className="w-[24%]"/><col className="w-[12%]"/><col className="w-[12%]"/><col className="w-[12%]"/><col className="w-[15%]"/><col className="w-[11%]"/><col className="w-[14%]"/></colgroup>
        <thead><tr><th>Cliente</th><th>Pedido</th><th>Parcela</th><th>Liquidado em</th><th className="text-right">Base</th><th className="text-right">Taxa</th><th className="text-right">Comissão</th></tr></thead>
        <tbody>{linhasPagas.map(l => <tr key={l.k}><td>{l.cliente || "—"}</td><td>{l.pedido || "—"}</td><td className="tabular-nums">{l.parcela}</td><td className="tabular-nums">{l.liquidadoEm}</td><td className="text-right tabular-nums">{l.base}</td><td className="text-right tabular-nums">{l.taxa}</td><td className="text-right tabular-nums">{fmtBRL(l.valor)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={6}>Total</td><td className="text-right tabular-nums">{fmtBRL(numero(extrato.valor_total))}</td></tr></tfoot>
      </table>
    </section>}
    {extrato && anteriores.length > 0 && <section className="bloco-mensal mt-4">
      <h3 className="text-[9pt] font-medium text-muted-foreground">Valores anteriores em aberto (não somados)</h3>
      <table className="tabela-mensal mt-1 w-full border-collapse text-[8pt]">
        <tbody>{anteriores.map((a, i) => <tr key={String(a.anterior_extrato_id ?? i)}><td>{mmAaaa(a.anterior_competencia_apuracao)}{numero(a.anterior_sequencia) > 1 ? ` (nº ${a.anterior_sequencia})` : ""}</td><td>{a.situacao ?? "—"}</td><td className="text-right tabular-nums">{fmtBRL(numero(a.valor))}</td></tr>)}</tbody>
      </table>
    </section>}
    {agenda.length > 0 && <section className="bloco-mensal mt-6">
      <h2 className="text-[11pt] font-medium">Previsão</h2>
      <table className="tabela-mensal tabela-recebiveis mt-2 w-full table-fixed border-collapse text-[8pt]">
        <colgroup><col className="w-[22%]"/><col className="w-[12%]"/><col className="w-[13%]"/><col className="w-[15%]"/><col className="w-[14%]"/><col className="w-[11%]"/><col className="w-[13%]"/></colgroup>
        <thead><tr><th>Cliente</th><th>Pedido</th><th>Parcela</th><th>Vencimento do cliente</th><th className="text-right">Base</th><th className="text-right">Taxa</th><th className="text-right">Comissão</th></tr></thead>
        {agenda.map(m => <tbody key={m.mes} className="mes-agenda">
          <tr className="cabecalho-mes"><td colSpan={6}>Pagamento em {mesNome(m.mes)}/{m.mes.slice(0, 4)} · títulos liquidados em {mesNome(somarMeses(m.mes, -1))}</td><td className="text-right tabular-nums">{fmtBRL(m.total)}</td></tr>
          {m.itens.map((it, i) => <tr key={i}><td className="truncate" title={it.cliente || undefined}>{it.cliente || "—"}</td><td className="whitespace-nowrap">{it.pedido || "—"}</td><td className="tabular-nums">{it.parcela}</td><td className="tabular-nums">{it.parcela === "complemento" ? "—" : it.pago ? `pago ${ddmm(it.vencimento)}` : ddmm(it.vencimento)}</td><td className="text-right tabular-nums">{it.base === null ? "—" : fmtBRL(it.base)}</td><td className="text-right tabular-nums">{rotuloTaxas(it.taxas)}</td><td className="text-right tabular-nums">{fmtBRL(it.comissao)}</td></tr>)}
        </tbody>)}
        <tfoot><tr><td colSpan={6}>Total previsto</td><td className="text-right tabular-nums">{fmtBRL(totalAgenda)}</td></tr></tfoot>
      </table>
    </section>}
    <RodapeMensal/>
  </section>;
}

/** Estilos de impressão do extrato — aplicar uma única vez por página (ver EstilosExtrato). */
export const ESTILOS_IMPRESSAO = `
  [aria-label="Minhas tarefas"] { display: none !important; }
  .documento-extrato { min-height: 100vh; background: hsl(var(--muted)); padding: 12mm 0; }
  .documento-extrato .pagina-a4 { box-sizing: border-box; width: 210mm; max-width: 100%; min-height: 297mm; margin: 0 auto 10mm; padding: 15mm; box-shadow: 0 1mm 4mm hsl(var(--foreground) / 0.12); font-family: 'DM Sans', system-ui, sans-serif; font-weight: 400; }
  .documento-extrato table { word-break: normal; overflow-wrap: normal; }
  .documento-extrato thead { display: table-header-group; }
  .documento-extrato tr, .documento-extrato tbody { break-inside: avoid; }
  .documento-extrato .tabela-mensal th { font-weight: 500; text-align: left; color: hsl(var(--muted-foreground)); border-block: 1px solid hsl(var(--border)); }
  .documento-extrato .tabela-mensal th.text-right { text-align: right; }
  .documento-extrato .tabela-mensal td { border-bottom: 1px solid hsl(var(--border)); vertical-align: top; }
  .documento-extrato .tabela-mensal th, .documento-extrato .tabela-mensal td { padding: 8px 4px; }
  .documento-extrato tfoot { display: table-row-group; font-weight: 500; }
  .documento-extrato .tabela-mensal tr.cabecalho-mes td { background: hsl(var(--muted)); font-weight: 600; }
  .documento-extrato .tabela-mensal tr.cabecalho-mes { break-after: avoid; page-break-after: avoid; }
  .documento-extrato .tabela-mensal td.tabular-nums { white-space: nowrap; }
  .documento-extrato .tabela-recebiveis th { word-break: normal; overflow-wrap: normal; }
  .documento-extrato .tabela-recebiveis th, .documento-extrato .tabela-recebiveis td { padding-inline: 3px; }
  @media screen and (max-width: 700px) {
    .documento-extrato .pagina-a4 { padding: 20px; min-height: 0; }
  }
  @page { size: A4; margin: 15mm; }
  @media print {
    html, body, #root { margin: 0 !important; padding: 0 !important; background: hsl(var(--card)) !important; }
    .documento-extrato { min-height: 0; padding: 0; background: hsl(var(--card)); }
    .documento-extrato .pagina-a4 { width: 180mm; max-width: none; min-height: 0; height: auto; margin: 0; padding: 0; box-shadow: none; overflow: visible; }
    .quebra-pagina { break-before: page; page-break-before: always; }
    .documento-extrato .bloco-mensal h2 { break-after: avoid; }
    .documento-extrato .bloco-mensal.mt-6 { margin-top: 16px; }
    .documento-extrato .bloco-mensal.py-6 { padding-top: 18px; padding-bottom: 18px; }
    .documento-extrato .rodape-mensal { margin-top: 16px; }
    .documento-extrato tbody { break-inside: auto; }
    .documento-extrato .rodape-mensal { break-inside: avoid; }
    .tela-apenas, .seletor-competencia { display: none !important; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
`;

export function EstilosExtrato() {
  return <style>{ESTILOS_IMPRESSAO}</style>;
}

/** Prestação de contas mensal compartilhada entre individual e lote. */
export function ExtratoRepresentanteDocumento({ vendedorId, competencia: competenciaProp, mostrarSeletor, onPronto }: {
  vendedorId: string; competencia: string | null; mostrarSeletor: boolean;
  /** Chamado quando os dados terminaram de carregar (com a mensagem de erro, se houver). */
  onPronto?: (erro: string | null) => void;
}) {
  const [, setParams] = useSearchParams();
  const competencia = competenciaProp ?? hojeISO().slice(0, 7);
  const competenciaValida = RE_COMPETENCIA.test(competencia);
  const representanteQ = useQuery({
    queryKey: ["representante-extrato-impressao", vendedorId],
    queryFn: () => lerTudo("vw_representante_financeiro", (q) => q.eq("vendedor_id", vendedorId)),
    enabled: Boolean(vendedorId) && competenciaValida,
  });
  const extratosQ = useQuery({
    queryKey: ["representante-extratos-fechados", vendedorId],
    queryFn: () => lerExtratosDoRepresentante(vendedorId),
    enabled: Boolean(vendedorId),
  });
  const extrato = extratosQ.data ? extratoDaCompetencia(extratosQ.data, competencia) : undefined;
  const detalhesQ = useQuery({
    queryKey: ["representante-extrato-posicao", vendedorId, competencia],
    queryFn: () => lerTudo("vw_comissao_detalhe", q => q.eq("vendedor_id", vendedorId), { col: "nf_emissao", asc: true }),
    enabled: Boolean(vendedorId) && competenciaValida,
  });
  const complementosQ = useQuery({
    queryKey: ["representante-extrato-complemento-pendente", vendedorId],
    queryFn: () => lerTudo("vw_comissao_complemento_pendente", q => q.eq("vendedor_id", vendedorId)),
    enabled: Boolean(vendedorId) && competenciaValida,
  });
  const pagamentoExtratoQ = useQuery({
    queryKey: ["representante-extrato-pagamento", extrato?.id],
    queryFn: () => {
      if (!extrato?.id) return [];
      return lerTudo("vw_comissao_extrato_ciclo", q => q.eq("extrato_id", extrato.id));
    },
    enabled: Boolean(extrato?.id),
  });
  const anterioresQ = useQuery({
    queryKey: ["representante-extrato-anteriores", extrato?.id],
    queryFn: () => {
      if (!extrato?.id) return [];
      return lerTudo("vw_comissao_extrato_anterior_aberto", q => q.eq("extrato_id", extrato.id), { col: "anterior_competencia", asc: true });
    },
    enabled: Boolean(extrato?.id),
  });
  const anoVendas = somarMeses(competencia, -1).slice(0, 4);
  const kpisQ = useQuery({
    queryKey: ["representante-extrato-kpis", vendedorId, anoVendas],
    queryFn: () => lerTudo("vw_comissao_kpi_representante_mes", q => q.eq("vendedor_id", vendedorId).gte("competencia", `${anoVendas}-01-01`).lte("competencia", `${anoVendas}-12-31`)),
    enabled: Boolean(vendedorId) && competenciaValida,
  });
  const carregando = kpisQ.isLoading || representanteQ.isLoading || extratosQ.isLoading || detalhesQ.isLoading || complementosQ.isLoading || anterioresQ.isLoading || pagamentoExtratoQ.isLoading;
  const erro = kpisQ.error || representanteQ.error || extratosQ.error || detalhesQ.error || complementosQ.error || anterioresQ.error || pagamentoExtratoQ.error;
  const representante = representanteQ.data?.[0];
  const sinal = !competenciaValida ? "Competência inválida" : carregando ? undefined
    : erro ? formatError(erro) : !representante ? "Representante não encontrado" : null;
  useEffect(() => { if (sinal !== undefined) onPronto?.(sinal); }, [sinal, onPronto]);

  if (!competenciaValida) {
    return <div className="flex min-h-screen items-center justify-center bg-background p-8 text-destructive-strong">Competência inválida. Use o formato AAAA-MM.</div>;
  }
  if (carregando) {
    return <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">Preparando o extrato…</div>;
  }
  if (erro) {
    return <div className="flex min-h-screen items-center justify-center bg-background p-8 text-destructive-strong">Falha ao preparar o extrato: {formatError(erro)}</div>;
  }
  if (!representante) {
    return <div className="flex min-h-screen items-center justify-center bg-background p-8 text-muted-foreground">Representante não encontrado.</div>;
  }

  let pagamentos: Linha[];
  try {
    pagamentos = pagamentosDoExtrato(Array.isArray(extrato?.detalhe) ? extrato.detalhe : [], detalhesQ.data ?? []);
  } catch (e) {
    return <div className="p-8 text-destructive-strong">Falha ao preparar o extrato: {formatError(e)}</div>;
  }
  const selo = extrato ? `Fechado em ${fmtData(extrato.fechado_em)}` : competenciaFechada(competencia) ? "Sem extrato" : "Prévia";
  const opcoes = opcoesCompetencia(extratosQ.data ?? []);
  const liberacoes = liberacoesEmExtratos(extratosQ.data ?? []);
  const parcelas = detalhesQ.data ?? [];
  if (!extrato && !(complementosQ.data?.length) && !parcelas.some(p => p.situacao_parcela === "vencida" || parcelaAReceber(p, liberacoes))) return null;

  return (
    <>
      {mostrarSeletor && <div className="seletor-competencia mx-auto mb-3 flex w-[210mm] max-w-full items-center gap-2 px-4 text-sm">
        <label htmlFor="competencia-extrato" className="text-muted-foreground">Competência</label>
        <select
          id="competencia-extrato"
          className="h-9 rounded-md border border-input bg-background px-2"
          value={competencia}
          onChange={(e) => setParams((p) => {
            const n = new URLSearchParams(p);
            n.set("competencia", e.target.value);
            return n;
          }, { replace: true })}
        >
          {opcoes.map((c) => (
            <option key={c} value={c}>{rotuloCompetencia(c)}</option>
          ))}
        </select>
        <span className="text-muted-foreground">{selo}</span>
      </div>}
      <DocumentoMensal competencia={competencia} representante={representante} extrato={extrato} parcelas={parcelas} complementos={complementosQ.data ?? []} pagamentos={pagamentos} extratos={extratosQ.data ?? []} kpis={kpisQ.data ?? []} anteriores={anterioresQ.data ?? []} pagamentoExtrato={pagamentoExtratoQ.data?.[0]}/>
    </>
  );
}
