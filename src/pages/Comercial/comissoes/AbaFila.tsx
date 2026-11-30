import { lazy, Suspense, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowUpRight, FileText, Loader2, Mail, RefreshCw, UserRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePodeVerAba } from "@/components/AbaGate";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { abrirDetalhe, useEstadoTela, useFocoAoVoltar, useRestaurarScroll } from "@/lib/navegacao";
import { formatError } from "@/lib/format-error";
import { cn } from "@/lib/utils";
import { DecidirDialog } from "../representantes/AbaCicloMensal";
import type { LinhaCiclo } from "../representantes/cicloMensal";
import { filtrarOrdenarFila, resumoFila, type LinhaFilaComissao } from "./fila";
import { fmtBRL, fmtCompetencia, fmtData } from "./fmt";
import { extratoComissaoPago } from "./pagamento";

const ContaPagarDetalheDrawer = lazy(() => import("@/components/financeiro/ContaPagarDetalheDrawer"));
const RESPONSAVEIS = [{ codigo: "representante", rotulo: "Representante" }, { codigo: "adm", rotulo: "ADM" }, { codigo: "financeiro", rotulo: "Financeiro" }] as const;
const ROTULO = { representante: "Representante", adm: "ADM", financeiro: "Financeiro", sistema: "Sistema" };

async function lerFila(): Promise<LinhaFilaComissao[]> {
  const linhas: LinhaFilaComissao[] = [];
  for (let inicio = 0; ; inicio += 500) {
    const { data, error } = await supabase.from("vw_comissao_fila").select("*")
      .order("dias_atraso", { ascending: false }).order("fase_ordem").order("extrato_id").range(inicio, inicio + 499);
    if (error) throw error;
    linhas.push(...(data ?? []) as LinhaFilaComissao[]);
    if ((data?.length ?? 0) < 500) return linhas;
  }
}

export function AbaFila() {
  const qc = useQueryClient();
  const nav = useNavigate(), location = useLocation();
  const [estado, setEstado] = useEstadoTela({ resp: "", extrato: "", decidir: "", titulo: "" });
  const comunicar = usePermissaoAcaoOuSuperAdmin("acao.pagar_comunicar");
  const criar = usePermissaoAcaoOuSuperAdmin("acao.pagar_criar");
  const conferir = usePermissaoAcaoOuSuperAdmin("acao.pagar_vincular");
  const representante = usePodeVerAba("tela.representantes");
  const pagar = usePodeVerAba("tela.fin_pagar");
  const q = useQuery({ queryKey: ["comissao-fila"], queryFn: lerFila });
  const linhas = useMemo(() => filtrarOrdenarFila(q.data ?? [], estado.resp), [q.data, estado.resp]);
  const resumo = useMemo(() => resumoFila(q.data ?? []), [q.data]);
  useFocoAoVoltar({ pronto: q.isSuccess, idsVisiveis: linhas.map(l => l.extrato_id) });
  useRestaurarScroll(null, q.isSuccess);
  const alvoId = estado.decidir || estado.extrato;
  const detalhe = useQuery({
    queryKey: ["comissao-ciclo-detalhe", alvoId], enabled: !!alvoId,
    queryFn: async (): Promise<LinhaCiclo> => {
      const { data, error } = await supabase.from("vw_comissao_extrato_ciclo").select("*").eq("extrato_id", alvoId).single();
      if (error) throw error;
      return data as LinhaCiclo;
    },
  });
  const invalidar = async () => { await qc.invalidateQueries({ predicate: query => query.meta?.pesada !== true }); };
  const executar = useMutation({
    mutationFn: async (l: LinhaFilaComissao) => {
      if (l.acao === "gerar_titulo") {
        const { data, error } = await supabase.rpc("fn_comissao_gerar_cpr", { p_extrato_id: l.extrato_id });
        if (error) throw error;
        const r = data as { ok?: boolean; erro?: string };
        if (r.ok !== true) throw new Error(r.erro ?? "O título não foi gerado.");
        return "Título a pagar gerado.";
      }
      const { data, error } = await supabase.functions.invoke("enviar-extrato-comissao", { body: { extrato_id: l.extrato_id, force: l.acao === "reenviar_email", cobranca: l.acao === "reenviar_email" } });
      if (error) {
        let mensagem = formatError(error);
        if ("context" in error && error.context instanceof Response) {
          const corpo = await error.context.clone().json().catch(() => null);
          mensagem = typeof corpo?.error === "string" ? corpo.error : mensagem;
        }
        throw new Error(mensagem);
      }
      if (data?.falhas?.length) throw new Error(data.falhas[0].erro);
      if (data?.ignorados?.length) throw new Error(data.ignorados[0].motivo);
      if (!data?.enviados) throw new Error("O envio não foi confirmado.");
      return l.acao === "reenviar_email" ? "Lembrete reenviado." : "Extrato enviado.";
    },
    onSuccess: async mensagem => { await invalidar(); toast.success(mensagem); },
    onError: error => toast.error(formatError(error)),
  });
  function acao(l: LinhaFilaComissao) {
    const ocupado = executar.isPending;
    const base = { size: "sm" as const, variant: "outline" as const, className: "h-auto min-h-8 w-full whitespace-normal px-2 py-1 text-xs" };
    if (l.acao === "nenhuma") return <span className="text-muted-foreground">—</span>;
    if (l.acao === "vincular_contraparte") return <Button {...base} disabled={!representante.podeVer} onClick={() => abrirDetalhe(nav, location, `/comercial/representantes/${l.vendedor_id}`, { foco: l.extrato_id, label: "Comissões" })}><UserRound className="h-3.5 w-3.5 shrink-0" />Vincular contraparte</Button>;
    if (l.acao === "pagar") return <Button {...base} disabled={!pagar.podeVer || !l.cpr_id} onClick={() => setEstado({ titulo: l.cpr_id ?? "" })}><ArrowUpRight className="h-3.5 w-3.5 shrink-0" />Ver título</Button>;
    if (l.acao === "decidir_documento") return <Button {...base} disabled={!conferir.permitido || ocupado} onClick={() => setEstado({ decidir: l.extrato_id, extrato: "" })}><FileText className="h-3.5 w-3.5 shrink-0" />Decidir</Button>;
    const permitido = l.acao === "gerar_titulo" ? criar.permitido : comunicar.permitido;
    return <Button {...base} disabled={!permitido || ocupado} onClick={() => executar.mutate(l)}>{ocupado && executar.variables?.extrato_id === l.extrato_id ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : l.acao === "gerar_titulo" ? <FileText className="h-3.5 w-3.5 shrink-0" /> : <Mail className="h-3.5 w-3.5 shrink-0" />}{l.acao === "gerar_titulo" ? "Gerar título" : l.acao === "enviar_email" ? "Enviar e-mail" : "Reenviar"}</Button>;
  }
  const alvo = (q.data ?? []).find(l => l.extrato_id === estado.extrato);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <Button variant={!estado.resp ? "secondary" : "ghost"} size="sm" aria-pressed={!estado.resp} onClick={() => setEstado({ resp: "" })}>Todos <span className="tabular-nums">{Object.values(resumo.porResponsavel).reduce((total, n) => total + n, 0)}</span></Button>
      {RESPONSAVEIS.map(r => <Button key={r.codigo} size="sm" variant={estado.resp === r.codigo ? "secondary" : "outline"} aria-pressed={estado.resp === r.codigo} onClick={() => setEstado({ resp: estado.resp === r.codigo ? "" : r.codigo })}>{r.rotulo}<span className="tabular-nums">{resumo.porResponsavel[r.codigo]}</span></Button>)}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm md:ml-auto"><span>A pagar <strong className="tabular-nums">{fmtBRL(resumo.aPagar)}</strong></span><span>Vencido <strong className="tabular-nums text-destructive">{fmtBRL(resumo.vencido)}</strong></span></div>
      <Button variant="ghost" size="icon" aria-label="Atualizar fila" disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} /></Button>
    </div>
    {q.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar a fila: {formatError(q.error)}</p> : q.isLoading ? <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando fila…</div> :
    <div className="border-y border-border bg-card">
      <Table className="w-full table-fixed max-md:block">
        <TableHeader className="max-md:hidden"><TableRow>
          <TableHead className="w-[15%] px-2">Representante</TableHead><TableHead className="w-[10%] px-2">Competência<br />(apurada)</TableHead><TableHead className="w-[9%] px-2 text-right">Valor</TableHead><TableHead className="w-[12%] px-2">Fase</TableHead><TableHead className="w-[9%] px-2">Prazo</TableHead><TableHead className="w-[6%] px-2 text-right">Atraso</TableHead><TableHead className="w-[16%] px-2">Pendência</TableHead><TableHead className="w-[12%] px-2">Responsável</TableHead><TableHead className="w-[11%] px-2">Ação</TableHead>
        </TableRow></TableHeader>
        <TableBody className="max-md:block">{linhas.map(l => <TableRow key={l.extrato_id} data-foco-id={l.extrato_id} tabIndex={0} aria-label={`Extrato de ${l.representante}, ${fmtCompetencia(l.competencia_apuracao)}`} className="cursor-pointer text-xs max-md:grid max-md:grid-cols-2 max-md:gap-x-2 max-md:p-2" onClick={() => setEstado({ extrato: l.extrato_id })} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setEstado({ extrato: l.extrato_id }); } }}>
          <TableCell className="break-words font-medium max-md:col-span-2 max-md:py-1">{l.representante}</TableCell>
          <TableCell className="tabular-nums max-md:py-1"><span className="mr-1 text-muted-foreground md:hidden">Competência</span>{fmtCompetencia(l.competencia_apuracao)}</TableCell>
          <TableCell className="px-2 text-right tabular-nums max-md:py-1">{fmtBRL(l.valor_total)}</TableCell>
          <TableCell className="max-md:col-span-2 max-md:py-1"><Badge variant="outline" className={cn("whitespace-normal text-xs", l.dias_atraso > 0 ? "border-warning/30 bg-warning/10 text-warning" : "border-info/30 bg-info/10 text-info")}>{l.fase_rotulo}</Badge></TableCell>
          <TableCell className="tabular-nums max-md:py-1"><span className="mr-1 text-muted-foreground md:hidden">Prazo</span>{fmtData(l.prazo)}</TableCell>
          <TableCell className={cn("text-right tabular-nums max-md:py-1", l.dias_atraso > 0 && "font-medium text-destructive")}>{l.dias_atraso > 0 ? `${l.dias_atraso} dias` : "—"}</TableCell>
          <TableCell className="break-words max-md:col-span-2 max-md:py-1">{l.pendencia}</TableCell>
          <TableCell className="break-words px-2 max-md:py-1">{ROTULO[l.responsavel]}</TableCell>
          <TableCell className="max-md:py-1" onClick={e => e.stopPropagation()}>{acao(l)}</TableCell>
        </TableRow>)}{!linhas.length && <TableRow><TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">Nenhuma comissão pendente neste filtro.</TableCell></TableRow>}</TableBody>
      </Table>
    </div>}
    <Dialog open={!!estado.extrato} onOpenChange={aberto => { if (!aberto) setEstado({ extrato: "" }); }}>
      <DialogContent><DialogHeader><DialogTitle>Extrato de comissão</DialogTitle><DialogDescription>{alvo?.representante ?? detalhe.data?.representante} · {fmtCompetencia(alvo?.competencia_apuracao ?? detalhe.data?.competencia_apuracao)}</DialogDescription></DialogHeader>
        {detalhe.isError ? <p role="alert" className="text-sm text-destructive">{formatError(detalhe.error)}</p> : detalhe.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : detalhe.data && <div className="space-y-3 text-sm">
          <div className="flex justify-between"><strong>{fmtBRL(detalhe.data.valor_total)}</strong><span>{extratoComissaoPago(detalhe.data) ? (detalhe.data.pago_em ? `Pago em ${fmtData(detalhe.data.pago_em)}` : "Pago") : `Pagar até ${fmtData(detalhe.data.pagar_ate)}`}</span></div>
          <p>{detalhe.data.pendencia}</p><dl className="grid grid-cols-2 gap-2"><dt>E-mail enviado</dt><dd>{fmtData(detalhe.data.enviado_em)}</dd><dt>Documento</dt><dd>{detalhe.data.documento_numero ? `${detalhe.data.documento_numero} · ${detalhe.data.documento_status}` : "Não recebido"}</dd><dt>Valor do documento</dt><dd>{detalhe.data.documento_valor == null ? "—" : fmtBRL(detalhe.data.documento_valor)}</dd><dt>Contraparte</dt><dd>{detalhe.data.tem_contraparte ? "Vinculada" : "Não vinculada"}</dd><dt>Título</dt><dd>{detalhe.data.cpr_status ?? "Não gerado"}</dd></dl>
          <Button variant="outline" disabled={!representante.podeVer} onClick={() => { const d = detalhe.data; if (d) abrirDetalhe(nav, location, `/comercial/representantes/${d.vendedor_id}?aba=extrato&competencia=${d.competencia?.slice(0, 7) ?? ""}`, { foco: d.extrato_id, label: "Comissões" }); }}><FileText className="h-4 w-4" />Abrir extrato completo</Button>
        </div>}
      </DialogContent>
    </Dialog>
    {estado.decidir && detalhe.isError && <p role="alert" className="text-sm text-destructive">{formatError(detalhe.error)}</p>}
    <DecidirDialog alvo={estado.decidir && conferir.permitido ? detalhe.data ?? null : null} decisao="aceitar" permitirEscolher onFechar={() => setEstado({ decidir: "" })} onFeito={invalidar} />
    {estado.titulo && pagar.podeVer && <Suspense fallback={<Loader2 className="h-5 w-5 animate-spin" />}><ContaPagarDetalheDrawer contaId={estado.titulo} onClose={() => setEstado({ titulo: "" })} /></Suspense>}
  </div>;
}