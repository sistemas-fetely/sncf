import type { ReactNode } from "react";
import { BonificacaoProvider, TagBonificadoPedido } from "@/components/pedidos/BonificacaoContexto";
import { GarantiaPedido } from "@/components/pedidos/GarantiaPedido";
import { SeloMesmaClientePedido } from "@/components/pedidos/SeloMesmaCliente";
import { CodProduto } from "@/components/produto/CodProduto";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { SeloConfirmacaoAutomatica, usePixSafrapay } from "@/components/venda-direta/PixSafrapay";
import { rotuloFormaPagamento } from "@/components/venda-direta/LinkCartao";
import { rawMessage } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TrilhaDevolucao, type DevolucaoVD } from "./DevolucaoVendaDireta";
import { SecaoCancelamentoNf, type CancelamentoNfSP } from "./CancelamentoComNfVD";
import { QK_VD_GAVETA, invalidarVendaDireta } from "./queryKeys";
import { TrocaCdAndamentoPainel } from "@/components/pedidos/TrocaCdAndamentoPainel";
import { naoMapeada, type ClassificacaoVD, type Marcos } from "./FunilVD";
import { cn } from "@/lib/utils";
import { EnderecoEntregaBloco } from "@/components/pedidos/EnderecoEntregaBloco";
import { ehCancelamentoComNf } from "@/components/devolucao/correcaoNf";
import { BotaoCorrigirNf } from "@/components/devolucao/CorrigirNfDialog";
import { BotaoCorrigirEnderecoEntrega } from "./CorrigirEnderecoEntregaDialog";
import { podeExibirCorrecaoEndereco } from "./enderecoEntregaVD";
import { EscolherCdVD } from "./EscolherCdVD";
import { usePermissoesTela } from "@/hooks/usePermissoesTela";
import { BlocosObservacaoVD } from "./ObservacoesPedidoVD";
import { VinculoClonePedido } from "./ClonePedidoVD";
import { ExpectativaClienteVD } from "./ExpectativaClienteVD";
import { SafrapayMaquininhaVD } from "./SafrapayMaquininhaVD";
import { InstrucaoExpedicaoBloco } from "@/components/pedidos/InstrucaoExpedicaoBloco";
import { campoVD } from "@/lib/pedidos/janelaEdicaoVD";
import { useJanelaEdicaoSncfVD } from "./useJanelaEdicaoVD";
import { AlterarEntregaVDDialog, BotaoAlterarEntregaVD } from "./AlterarEntregaVD";
import { useState } from "react";

export interface LinhaGaveta {
  id: string;
  id_externo: string | null;
  cliente_nome: string | null;
  cliente_id?: string | null;
  situacao?: string | null;
  cliente_telefone: string | null;
  cliente_cpf_mascarado?: string | null;
  modal: string | null;
  endereco_entrega?: Record<string, unknown> | null;
  frete: { servico?: string | null; custo?: number | null; cobrado?: number | null; gratis?: boolean | null } | null;
  pagamento: "pix" | "pix_safra" | "cartao" | "cartao_maquininha" | "bonificacao" | "conta_corrente_socio" | null;
  pagamento_confirmado_em?: string | null;
  link_pagamento: string | null;
  nf_numero: string | number | null;
  bling_pedido_numero: string | number | null;
  valor_liquido: number | null;
  credito_aplicado?: number | null;
  /** Vindos da view da gestão: o botão de correção decide o estágio com eles. */
  estagio?: string | null;
  fila_status?: string | null;
  cancelado_em?: string | null;
  instrucao_expedicao?: string | null;
  observacao_pedido?: string | null;
  data_expectativa_cliente?: string | null;
  despachar_ate?: string | null;
  despacho_rotulo?: string | null;
  despacho_situacao?: string | null;
  despacho_motivo_sem_data?: string | null;
  despacho_servico?: string | null;
  despacho_prazo_dias?: number | null;
}

interface Item { id: string; sku: string; descricao: string | null; quantidade: number; valor_unitario: number | null; subtotal: number | null }
interface Prod { sku: string; cod_cadastro: string | null; nome_comercial: string | null }
interface Evento { id: string; criado_em: string; tipo_evento: string; descricao: string | null }
interface Link { status: string; url: string | null; max_parcelas: number | null; expira_em: string | null; nsu: string | null; pago_em: string | null; erro: string | null }

const dataHora = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{titulo}</h3>
      <div className="text-sm">{children}</div>
    </section>
  );
}
function Par({ k, v }: { k: string; v: ReactNode }) {
  return <div className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="text-right">{v}</span></div>;
}
function Erro({ e }: { e: unknown }) {
  return <p className="text-sm text-destructive">{rawMessage(e)}</p>;
}


/** Sincroniza cod_cadastro + nome dos SKUs (doutrina COD-CADASTRO-É-O-NOME-DO-PRODUTO). */
export function useProdutosPorSku(skus: string[]) {
  return useQuery({
    queryKey: ["vd-produtos-sku", [...skus].sort().join(",")],
    enabled: skus.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("sncf_produtos" as never).select("sku, cod_cadastro, nome_comercial").in("sku", skus);
      if (error) throw error;
      return new Map(((data ?? []) as unknown as Prod[]).map((p) => [p.sku, p]));
    },
  });
}

const dm = (s: string) => {
  const p = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(s));
  const v = (t: Intl.DateTimeFormatPartTypes) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("day")}/${v("month")} ${v("hour")}:${v("minute")}`;
};

function LinhaDoTempo({ c }: { c: ClassificacaoVD }) {
  const m: Marcos = c.marcos ?? {};
  const passos: { k: string; label: string; em: string | null | undefined }[] = [
    { k: "criado", label: "Pedido criado", em: m.criado_em },
    { k: "pago", label: "Pago", em: m.pago_em },
    { k: "bling", label: m.bling_numero ? `No Bling (#${m.bling_numero})` : "No Bling", em: m.bling_em },
    { k: "nf", label: m.nf_numero ? `NF emitida (${m.nf_numero})` : "NF emitida", em: m.nf_em },
    { k: "puxado", label: "Puxado na Mesa SP", em: m.puxado_em },
    { k: "embalado", label: "Embalado", em: m.embalado_em },
    ...(m.despachado_em ? [{ k: "despachado", label: "Despachado", em: m.despachado_em }] : []),
    { k: "entregue", label: "Entregue/Retirado", em: m.entregue_em },
    ...(m.cancelado_em ? [{ k: "cancelado", label: "Cancelado", em: m.cancelado_em }] : []),
  ];
  const semMapa = naoMapeada(c);
  return (
    <section className="space-y-3">
      <div className="space-y-1 rounded-md border bg-card p-3 text-sm">
        <div className="text-xs text-muted-foreground">{c.fase_rotulo ?? "—"} › <span className={cn("font-medium text-foreground", semMapa && "text-destructive-strong")}>{semMapa ? "Situação não mapeada — avisar Sistemas" : c.etapa_rotulo}</span></div>
        {c.etapa_detalhe && <div className={cn("text-xs", c.etapa_tom === "critico" ? "text-destructive-strong" : "text-muted-foreground")}>{c.etapa_detalhe}</div>}
        <div className="text-xs text-muted-foreground">Responsável: <span className="text-foreground">{c.responsavel_rotulo ?? "—"}</span></div>
        {c.proxima_acao && <div className="text-xs">→ {c.proxima_acao}</div>}
      </div>
      <ol className="space-y-0">
        {passos.map((p, i) => (
          <li key={p.k} className="relative flex gap-3 pb-3 last:pb-0">
            {i < passos.length - 1 && <span className={cn("absolute left-[5px] top-3 h-full w-px", p.em ? "bg-primary" : "bg-border")} aria-hidden="true" />}
            <span className={cn("relative mt-1 h-[11px] w-[11px] shrink-0 rounded-full border-2", p.em ? (p.k === "cancelado" ? "border-destructive bg-destructive" : "border-primary bg-primary") : "border-border bg-card")} />
            <div className="flex flex-1 justify-between gap-2 text-sm">
              <span className={p.em ? "text-foreground" : "text-muted-foreground"}>{p.label}</span>
              <span className="tabular-nums text-xs text-muted-foreground">{p.em ? dm(p.em) : "pendente"}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function GavetaPedidoVD({ linha, modalLabel, onClose, acoes, devolucao, cancelamentoNf, classificacao }: {
  linha: LinhaGaveta | null;
  modalLabel: (m: string | null) => string;
  onClose: () => void;
  acoes?: ReactNode;
  devolucao?: DevolucaoVD | null;
  cancelamentoNf?: CancelamentoNfSP | null;
  classificacao?: ClassificacaoVD | null;
}) {
  const { podeEditar } = usePermissoesTela("tela.venda_direta_gestao");
  const qc = useQueryClient();
  const id = linha?.id;
  const itensQ = useQuery({
    queryKey: [...QK_VD_GAVETA, "itens", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("pedido_itens" as never)
        .select("id, sku, descricao, quantidade, valor_unitario, subtotal").eq("pedido_id", id as string).order("ordem");
      if (error) throw error;
      return (data ?? []) as unknown as Item[];
    },
  });
  const skus = Array.from(new Set((itensQ.data ?? []).map((i) => i.sku)));
  const prodQ = useProdutosPorSku(skus);
  const saldoQ = useQuery({
    queryKey: [...QK_VD_GAVETA, "saldo", skus.join(",")],
    enabled: skus.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("vw_estoque_centro" as never).select("sku, disponivel").eq("centro", "SITE-SP").in("sku", skus);
      if (error) throw error;
      return new Map(((data ?? []) as unknown as { sku: string; disponivel: number | null }[]).map((r) => [r.sku, Number(r.disponivel ?? 0)]));
    },
  });
  const linkQ = useQuery({
    queryKey: [...QK_VD_GAVETA, "link", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("pagamento_link" as never)
        .select("status, url, max_parcelas, expira_em, nsu, pago_em, erro").eq("pedido_id", id as string)
        .order("criado_em", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as Link | null;
    },
  });
  const pixSafraQ = usePixSafrapay(linha?.pagamento === "pix" ? id : null);
  const evQ = useQuery({
    queryKey: [...QK_VD_GAVETA, "eventos", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("pedido_eventos" as never)
        .select("id, criado_em, tipo_evento, descricao").eq("pedido_id", id as string)
        .order("criado_em", { ascending: false }).limit(15);
      if (error) throw error;
      return (data ?? []) as unknown as Evento[];
    },
  });

  const janelaSncfQ = useJanelaEdicaoSncfVD(id);
  const [alterarEntrega, setAlterarEntrega] = useState(false);
  const instrQ = useQuery({
    queryKey: [...QK_VD_GAVETA, "instrucao", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("pedidos").select("id, instrucao_expedicao, instrucao_expedicao_lida_em").eq("id", id as string).maybeSingle();
      if (error) throw error;
      return data as { id: string; instrucao_expedicao: string | null; instrucao_expedicao_lida_em: string | null } | null;
    },
  });
  const campoEntrega = janelaSncfQ.data ? campoVD(janelaSncfQ.data, "entrega") : janelaSncfQ.isError ? { pode: false, motivo: rawMessage(janelaSncfQ.error) } : null;
  const campoInstr = janelaSncfQ.data ? campoVD(janelaSncfQ.data, "instrucao_expedicao") : null;

  const l = linha;
  // Correção de NF na gaveta: só com NF emitida e sem cancelamento; o próprio botão decide o resto
  // (venda direta é elegível pela origem) e a prévia do banco é o juiz final.
  const corrigirNf = !!l && l.nf_numero != null && String(l.nf_numero).trim() !== "" && !l.cancelado_em;
  return (
    <Sheet open={!!l} onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 bg-card p-0 text-card-foreground sm:max-w-[480px]">
        <SheetHeader className="border-b bg-muted p-4">
          <SheetTitle>{l?.id_externo}</SheetTitle>
          <SheetDescription>{l?.cliente_nome ?? "—"} · <span className="tabular-nums">{formatBRL(l?.valor_liquido ?? null)}</span></SheetDescription>
        </SheetHeader>
        {l && (
          <div className="flex-1 space-y-5 overflow-y-auto p-4">
            <TrocaCdAndamentoPainel pedidoId={l.id} onMudou={() => invalidarVendaDireta(qc)} />
            <VinculoClonePedido pedidoId={l.id} />
            <GarantiaPedido pedidoId={l.id} />
            <SeloMesmaClientePedido pedidoId={l.id} />
            <ExpectativaClienteVD key={`exp-${l.id}`} pedidoId={l.id} data={l.data_expectativa_cliente} estagio={l.estagio}
              cancelado={!!l.cancelado_em} podeEditar={podeEditar} despacho={l} />
            {classificacao && <LinhaDoTempo c={classificacao} />}
            <BlocosObservacaoVD instrucao={null} observacao={l.observacao_pedido} />
            {instrQ.isError ? <Erro e={instrQ.error} /> : instrQ.data && (podeEditar || instrQ.data.instrucao_expedicao) && (
              <InstrucaoExpedicaoBloco key={`instr-${l.id}`} pedido={instrQ.data}
                bloqueio={!podeEditar ? "Sem permissão." : campoInstr && !campoInstr.pode ? campoInstr.motivo ?? "Fora da janela." : !campoInstr ? "Verificando…" : null} />
            )}
            <EscolherCdVD key={l.id} pedido={l} etapa={classificacao?.etapa ?? null} podeEditar={podeEditar}
              itens={itensQ.data ?? []} itensProntos={itensQ.isSuccess} />
            <Secao titulo="Itens">
              {itensQ.isLoading ? <Skeleton className="h-16 w-full" /> : itensQ.isError ? <Erro e={itensQ.error} /> : (itensQ.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Nenhum item.</p>
              ) : (
                <div className="divide-y rounded-md border bg-card">
                  {prodQ.isError && <Erro e={prodQ.error} />}
                  {saldoQ.isError && <Erro e={saldoQ.error} />}
                  {itensQ.data!.map((i) => {
                    const p = prodQ.data?.get(i.sku);
                    const saldo = saldoQ.data?.get(i.sku) ?? (saldoQ.data ? 0 : null);
                    const falta = saldo != null && saldo < Number(i.quantidade);
                    return (
                      <div key={i.id} className="space-y-1 p-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <CodProduto chave={i.sku} />
                            <div className="text-xs text-muted-foreground">{p?.nome_comercial ?? i.descricao ?? "—"}</div>
                          </div>
                          {falta && <span className="shrink-0 text-xs text-destructive-strong">Sem saldo no Site SP</span>}
                        </div>
                        <div className="grid grid-cols-[1fr_auto] gap-3 text-xs tabular-nums text-muted-foreground">
                          <span className="text-right">{Number(i.quantidade)} × {formatBRL(i.valor_unitario)}</span>
                          <span className="min-w-24 text-right text-foreground">{formatBRL(i.subtotal)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Secao>

            <Secao titulo="Cliente">
              <Par k="Nome" v={l.cliente_nome ?? "—"} />
              <Par k="Telefone" v={l.cliente_telefone ?? "—"} />
              <Par k="CPF" v={l.cliente_cpf_mascarado ?? "—"} />
            </Secao>

            <Secao titulo="Entrega">
              <Par k="Modal" v={modalLabel(l.modal)} />
              {podeEditar && <div><BotaoAlterarEntregaVD campo={campoEntrega} onAbrir={() => setAlterarEntrega(true)} /></div>}
              {alterarEntrega && <AlterarEntregaVDDialog pedido={l} onClose={() => setAlterarEntrega(false)} />}
              {l.modal !== "retirada" && <EnderecoEntregaBloco endereco={l.endereco_entrega} acoes={podeExibirCorrecaoEndereco(l, devolucao?.status === "concluida") ? <BotaoCorrigirEnderecoEntrega key={l.id} pedido={l} /> : undefined} />}
              <Par k="Frete cobrado" v={<span className="tabular-nums">{l.frete ? (l.frete.gratis || Number(l.frete.cobrado ?? 0) === 0 ? "Grátis" : formatBRL(l.frete.cobrado)) : "—"}</span>} />
              <Par k="Custo do frete" v={<span className="tabular-nums">{l.frete?.custo != null ? formatBRL(l.frete.custo) : "—"}</span>} />
              {(() => {
                const ee = (l.endereco_entrega ?? {}) as any;
                const bf = ee?.frete?.beneficio;
                const dp = ee?.desconto;
                const txtBen = (b: any) => b.tipo === "gratis" ? "Grátis" : b.tipo === "pct" ? `${b.valor_informado ?? b.valor}%` : formatBRL(b.valor_informado ?? b.valor);
                return (
                  <>
                    {bf && bf.tipo && bf.tipo !== "nenhum" && (
                      <Par k="Benefício no frete" v={<span><span className="tabular-nums">{txtBen(bf)}</span>{bf.motivo && <span className="block text-xs text-muted-foreground">{bf.motivo}</span>}</span>} />
                    )}
                    {dp && Number(dp.valor ?? 0) > 0 && (
                      <Par k="Desconto do pedido" v={<span><span className="tabular-nums">−{formatBRL(dp.valor)}{dp.tipo === "pct" ? ` (${dp.valor_informado}%)` : ""}</span>{dp.motivo && <span className="block text-xs text-muted-foreground">{dp.motivo}</span>}</span>} />
                    )}
                  </>
                );
              })()}
            </Secao>

            <Secao titulo="Pagamento">
              {Number(l.credito_aplicado ?? 0) > 0 && <Par k="Crédito aplicado" v={<span className="tabular-nums">{formatBRL(l.credito_aplicado ?? 0)}</span>} />}
              <Par k="Forma" v={l.pagamento === "conta_corrente_socio" ? "Conta corrente sócio" : l.pagamento === "bonificacao" ? <BonificacaoProvider ids={[l.id]}><TagBonificadoPedido pedidoId={l.id} /></BonificacaoProvider> : l.pagamento === "cartao_maquininha" ? "Cartão maquininha" : rotuloFormaPagamento(l.pagamento)} />
              <Par k="Status" v={l.pagamento === "conta_corrente_socio" ? "Lançado na conta corrente" : l.pagamento === "bonificacao" ? "Sem cobrança" : l.pagamento_confirmado_em ? `Confirmado em ${dataHora(l.pagamento_confirmado_em)}` : "Aguardando"} />
              {l.pagamento === "cartao_maquininha" && !l.pagamento_confirmado_em && <SafrapayMaquininhaVD pedidoId={l.id} />}
              {(l.pagamento === "cartao" || l.pagamento === "pix_safra" || linkQ.data) && (
                linkQ.isLoading ? <Skeleton className="h-10 w-full" /> : linkQ.isError ? <Erro e={linkQ.error} /> : !linkQ.data ? (
                  <Par k="Link" v="Nenhum link gerado" />
                ) : (
                  <>
                    {linkQ.data.erro?.startsWith("Pago via PIX no link") && (
                      <p className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-warning-strong">{linkQ.data.erro}</p>
                    )}
                    <Par k={l.pagamento === "pix_safra" ? "Link PIX Safra" : "Link"} v={linkQ.data.status === "pago" ? (l.pagamento === "pix" || l.pagamento === "pix_safra" ? "pago com PIX" : "pago com cartão") : linkQ.data.status} />
                    {linkQ.data.url && <Par k="URL" v={<a className="break-all text-primary underline-offset-2 hover:underline" href={linkQ.data.url} target="_blank" rel="noreferrer">abrir link</a>} />}
                    {l.pagamento === "cartao" && <Par k="Parcelas" v={linkQ.data.max_parcelas && linkQ.data.max_parcelas > 1 ? `em até ${linkQ.data.max_parcelas}x` : "à vista"} />}
                    <Par k="Validade" v={linkQ.data.expira_em ? `vale até ${dataHora(linkQ.data.expira_em)}` : "—"} />
                    <Par k="NSU" v={<span className="tabular-nums">{linkQ.data.nsu ?? "—"}</span>} />
                  </>
                )
              )}
              {l.pagamento === "pix" && !linkQ.data && (pixSafraQ.data ? (
                <Par k="Link PIX Safra" v={<SeloConfirmacaoAutomatica />} />
              ) : (
                <Par k="PIX QR (antigo)" v={l.link_pagamento ? <a className="text-primary underline-offset-2 hover:underline" href={l.link_pagamento} target="_blank" rel="noreferrer">abrir página do QR</a> : "—"} />
              ))}
            </Secao>

            <Secao titulo="Fiscal">
              <Par k="NF" v={<span className="tabular-nums">{l.nf_numero ?? "—"}</span>} />
              <Par k="Nº Bling" v={<span className="tabular-nums">{l.bling_pedido_numero ?? "—"}</span>} />
            </Secao>

            {cancelamentoNf && ehCancelamentoComNf(cancelamentoNf.finalidade) && <Secao titulo="Cancelamento com NF"><SecaoCancelamentoNf c={cancelamentoNf} idExterno={l.id_externo} /></Secao>}
            {devolucao && <Secao titulo="Reembolso"><TrilhaDevolucao devolucao={devolucao} /></Secao>}

            <Secao titulo="Histórico">
              {evQ.isLoading ? <Skeleton className="h-16 w-full" /> : evQ.isError ? <Erro e={evQ.error} /> : (evQ.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Sem eventos.</p>
              ) : (
                <ol className="space-y-2">
                  {evQ.data!.map((e) => (
                    <li key={e.id} className="border-l-2 pl-2">
                      <div className="text-xs tabular-nums text-muted-foreground">{dataHora(e.criado_em)}</div>
                      <div>{e.descricao ?? e.tipo_evento}</div>
                    </li>
                  ))}
                </ol>
              )}
            </Secao>
          </div>
        )}
        {(acoes || corrigirNf) && (
          <SheetFooter className="flex flex-row flex-wrap gap-2 border-t p-4 sm:justify-start">
            {acoes}
            {corrigirNf && l && (
              <BotaoCorrigirNf
                pedido={{ id: l.id, origem: "venda_direta", estagio: l.estagio, cancelado_em: l.cancelado_em, nf_numero: l.nf_numero != null ? String(l.nf_numero) : null }}
              />
            )}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
