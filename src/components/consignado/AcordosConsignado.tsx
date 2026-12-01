import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { cn } from "@/lib/utils";
import { AcordoDialog, LancamentoAcordoDialog } from "./AcordoDialogs";
import { AbaterTituloAcordoDialog } from "./AbaterTituloAcordoDialog";
import { NfParceiroDialog } from "./NfParceiroDialog";
import { NfBonificacaoLancamento } from "./NfBonificacao";
import { totaisLancamentosPorAcordo, conferirRespostaAcordo, lerAcordos, lerListaConsignado, tiposAcordo, tiposLancamento, type AcordoSaldo } from "./acordos";
import { lancamentoSemTitulo, podeAbaterLancamento, podeCancelarLancamento } from "./acordoComplemento";

const rotulosStatusLancamento: Record<string, string> = { lancado: "a abater", abatido: "abatido", efetivado: "baixa de estoque", cancelado: "cancelado" };

interface Lancamento { id: string; acordo_id: string; data: string; tipo: string; descricao: string; valor: number; nfs_stage_id: string | null; status: string; acerto_id: string | null; nf_bonificacao_id: string | null }

export function AcordosConsignado({ parceiroId, abrirAcerto }: { parceiroId: string; abrirAcerto: (id: string) => void }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.consignado_contrato_gerir");
  const [params, setParams] = useSearchParams();
  const [editar, setEditar] = useState<AcordoSaldo | null>(null);
  const [dialog, setDialog] = useState(false);
  const [lancar, setLancar] = useState(false);
  const [cancelar, setCancelar] = useState<Lancamento | null>(null);
  const [abater, setAbater] = useState<Lancamento | null>(null);
  const [motivo, setMotivo] = useState("");
  const [bonificacao, setBonificacao] = useState(false);
  const q = useQuery({ queryKey: ["consignado-acordos", parceiroId], queryFn: async () => {
    const [saldos, dados] = await Promise.all([
      lerAcordos(parceiroId),
      lerListaConsignado<{ id: string; observacao: string | null }>((inicio, fim) => (supabase as any)
        .from("consignado_acordo").select("id,observacao").eq("parceiro_id", parceiroId).order("id").range(inicio, fim)),
    ]);
    const obs = new Map(dados.map(a => [a.id, a.observacao]));
    return saldos.map(a => ({ ...a, observacao: obs.get(a.acordo_id) ?? null }));
  } });
  const escolhido = params.get("acordo");
  const selecionado = q.data?.find(a => a.acordo_id === escolhido) ?? null;
  const lancamentosQ = useQuery({
    queryKey: ["consignado-acordo-lancamentos", parceiroId, (q.data ?? []).map(a => a.acordo_id)], enabled: !!q.data?.length,
    queryFn: () => lerListaConsignado<Lancamento>((inicio, fim) => (supabase as any)
      .from("consignado_acordo_lancamento").select("id,acordo_id,data,tipo,descricao,valor,nfs_stage_id,status,acerto_id,nf_bonificacao_id,consignado_acordo!inner(parceiro_id)")
      .eq("consignado_acordo.parceiro_id", parceiroId).order("data", { ascending: false }).order("id").range(inicio, fim)),
  });
  const nomeAcordo = new Map((q.data ?? []).map(a => [a.acordo_id, a.descricao]));
  const lancamentosVisiveis = (lancamentosQ.data ?? []).filter(l => !selecionado || l.acordo_id === selecionado.acordo_id);
  const totaisAcordo = totaisLancamentosPorAcordo(lancamentosVisiveis);
  const refsQ = useQuery({
    queryKey: ["consignado-acordo-referencias", lancamentosQ.data], enabled: !!lancamentosQ.data?.length,
    queryFn: async () => {
      const nfs: Record<string, string> = {}; const acertos: Record<string, string> = {};
      const nfIds = [...new Set((lancamentosQ.data ?? []).flatMap(l => l.nfs_stage_id ? [l.nfs_stage_id] : []))];
      const acertoIds = [...new Set((lancamentosQ.data ?? []).flatMap(l => l.acerto_id ? [l.acerto_id] : []))];
      for (const [tabela, ids, coluna, destino] of [
        ["nfs_stage", nfIds, "nf_numero", nfs], ["consignado_acerto", acertoIds, "numero", acertos],
      ] as const) {
        for (let i = 0; i < ids.length; i += 200) {
          const { data, error } = await (supabase as any).from(tabela).select(`id,${coluna}`).in("id", ids.slice(i, i + 200)).order("id").range(0, 199);
          if (error) throw new Error(error.message);
          for (const row of data ?? []) destino[row.id] = row[coluna] ?? "—";
        }
      }
      return { nfs, acertos };
    },
  });
  const cancelarM = useMutation({
    mutationFn: async () => {
      if (!permitido || !cancelar || cancelar.status !== "lancado") throw new Error("Só é possível cancelar um lançamento ainda não abatido.");
      if (!motivo.trim()) throw new Error("Informe o motivo do cancelamento.");
      const { data, error } = await (supabase as any).rpc("fn_consignado_acordo_cancelar_lancamento", { p_lancamento_id: cancelar.id, p_motivo: motivo.trim() });
      if (error) throw new Error(error.message);
      conferirRespostaAcordo(data);
    },
    onSuccess: async () => { await qc.invalidateQueries(); toast.success("Lançamento cancelado"); setCancelar(null); },
    onError: (e: Error) => toast.error(e.message),
  });
  const escolher = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set("acordo", id); else next.delete("acordo"); setParams(next, { replace: true }); };
  return <section className="space-y-5">
    <div className="flex items-center justify-between gap-3"><h2 className="font-display text-xl">Acordos de investimento</h2><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!permitido} onClick={() => setBonificacao(true)}>Lançar bonificação (NF do parceiro)</Button><Button disabled={!permitido} onClick={() => { setEditar(null); setDialog(true); }}><Plus className="h-4 w-4" />Novo acordo</Button></div></div>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : q.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !q.data?.length ? <p className="py-6 text-center text-sm text-muted-foreground">Nenhum acordo registrado.</p> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {q.data.map(a => <Card key={a.acordo_id} className={cn("card-shadow min-w-0", selecionado?.acordo_id === a.acordo_id && "border-primary")}>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2"><Badge variant="outline">{tiposAcordo[a.tipo as keyof typeof tiposAcordo] ?? a.tipo}</Badge><Badge variant="outline" className={a.status === "ativo" ? "text-success border-success/40" : "text-muted-foreground"}>{a.status}</Badge></div>
          <Button variant="link" className="h-auto w-full justify-start p-0 whitespace-normal text-left text-base text-foreground" onClick={() => escolher(a.acordo_id)} aria-label={`Abrir acordo ${a.descricao}`}>{a.descricao}</Button>
          <p className="text-xs text-muted-foreground">{formatDateBR(a.vigencia_inicio)} — {formatDateBR(a.vigencia_fim)}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{[["Teto", a.valor_teto], ["Lançado", a.lancado], ["Abatido", a.abatido], ["A abater", a.a_abater]].map(([nome, valor]) => <div key={nome}><dt className="text-xs text-muted-foreground">{nome}</dt><dd className="text-sm tabular-nums">{formatBRL(Number(valor))}</dd></div>)}</dl>
          <div><div className="mb-2 flex flex-wrap justify-between gap-1 text-xs"><span>Teto disponível</span><strong className="tabular-nums">{formatBRL(a.teto_disponivel)}</strong></div><Progress value={Number(a.valor_teto) > 0 ? Math.max(0, Math.min(100, Number(a.teto_disponivel) / Number(a.valor_teto) * 100)) : 0} aria-label="Teto disponível" /></div>
          <div className="flex flex-wrap justify-between gap-2"><Button size="sm" variant="outline" onClick={() => escolher(a.acordo_id)}>Lançamentos</Button>{a.status === "ativo" && <><Button size="sm" variant="outline" disabled={!permitido} onClick={() => { escolher(a.acordo_id); setLancar(true); }}>Lançar dinheiro</Button><Button size="sm" variant="ghost" disabled={!permitido} onClick={() => { setEditar(a); setDialog(true); }}><Pencil className="h-3 w-3" />Editar</Button></>}</div>
        </CardContent>
      </Card>)}
    </div>}
    {!!q.data?.length && <section className="space-y-3">
      <h3 className="font-display text-lg">Extrato dos acordos</h3>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por acordo"><Button size="sm" variant={!selecionado ? "default" : "outline"} aria-pressed={!selecionado} onClick={() => escolher(null)}>Todos</Button>{q.data.map(a => <Button key={a.acordo_id} size="sm" variant={selecionado?.acordo_id === a.acordo_id ? "default" : "outline"} aria-pressed={selecionado?.acordo_id === a.acordo_id} className="h-auto whitespace-normal text-left" onClick={() => escolher(a.acordo_id)}>{a.descricao}</Button>)}</div>
      {lancamentosQ.error ? <p role="alert" className="text-sm text-destructive">{lancamentosQ.error.message}</p> : lancamentosQ.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !lancamentosVisiveis.length ? <p className="py-5 text-sm text-muted-foreground">Sem lançamentos.</p> : <div className="border-y border-border bg-card">
        {refsQ.error && <p role="alert" className="p-3 text-sm text-destructive">{refsQ.error.message}</p>}
        <Table className="w-full table-fixed"><TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Acordo</TableHead><TableHead>Tipo</TableHead><TableHead>Documento</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Status</TableHead><TableHead className="w-36">Ações</TableHead></TableRow></TableHeader><TableBody>
          {lancamentosVisiveis.map(l => <TableRow key={l.id} className="consignado-acordo-linha">
            <TableCell data-label="Data" className="text-xs">{formatDateBR(l.data)}</TableCell>
            <TableCell data-label="Acordo" className="break-words text-xs">{nomeAcordo.get(l.acordo_id) ?? "—"}</TableCell>
            <TableCell data-label="Tipo" className="text-xs">{l.tipo === "produto" ? "Bonificação em produto" : tiposLancamento[l.tipo as keyof typeof tiposLancamento] ?? l.tipo}</TableCell>
            <TableCell data-label="Documento" className="break-words text-xs">{l.nfs_stage_id ? `NF ${refsQ.isFetching ? "…" : refsQ.data?.nfs[l.nfs_stage_id] ?? "—"}` : lancamentoSemTitulo(l) ? "— sem título" : l.acerto_id ? <Button variant="link" className="h-auto p-0 whitespace-normal text-left text-xs" onClick={() => { if (l.acerto_id) abrirAcerto(l.acerto_id); }}>{refsQ.data?.acertos[l.acerto_id] ?? "Abrir acerto"}</Button> : "—"}</TableCell>
            <TableCell data-label="Descrição" className="break-words text-xs">{l.descricao}</TableCell>
            <TableCell data-label="Valor" className="text-right text-xs tabular-nums">{formatBRL(l.valor)}</TableCell>
            <TableCell data-label="Status"><Badge variant="outline" className={cn("text-xs whitespace-normal", l.status === "efetivado" && "border-consignado-bonificacao/40 bg-consignado-bonificacao/10 text-consignado-bonificacao")}>{rotulosStatusLancamento[l.status] ?? l.status}</Badge></TableCell>
            <TableCell>{l.tipo === "produto" && l.status === "efetivado" && <NfBonificacaoLancamento lancamentoId={l.id} nfId={l.nf_bonificacao_id} />}{(podeAbaterLancamento(l) || podeCancelarLancamento(l)) && <div className="flex flex-wrap items-center gap-1">{podeAbaterLancamento(l) && <Button variant="outline" size="sm" className="h-auto whitespace-normal text-xs" disabled={!permitido} onClick={() => setAbater(l)}>Abater em título</Button>}{podeCancelarLancamento(l) && <Button variant="ghost" size="icon" disabled={!permitido} title="Cancelar lançamento" aria-label={`Cancelar lançamento ${l.descricao}`} onClick={() => { setCancelar(l); setMotivo(""); }}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</div>}</TableCell>
          </TableRow>)}
        </TableBody></Table>
        <div className="space-y-1 border-t border-border p-3 text-xs">{q.data.filter(a => !selecionado || a.acordo_id === selecionado.acordo_id).map(a => <div key={a.acordo_id} className="flex flex-wrap justify-between gap-2"><span className="break-words">{a.descricao}</span><span className="tabular-nums">Total {formatBRL(totaisAcordo[a.acordo_id] ?? 0)} · Teto disponível {formatBRL(a.teto_disponivel)}</span></div>)}</div>
      </div>}
    </section>}
    {bonificacao && <NfParceiroDialog parceiroId={parceiroId} classeInicial="bonificacao" fechar={() => setBonificacao(false)} />}
    <AcordoDialog aberto={dialog} fechar={() => setDialog(false)} parceiroId={parceiroId} acordo={editar} />
    <AbaterTituloAcordoDialog parceiroId={parceiroId} lancamento={abater} fechar={() => setAbater(null)} />
    {selecionado && <LancamentoAcordoDialog aberto={lancar} fechar={() => setLancar(false)} parceiroId={parceiroId} acordo={selecionado} />}
    <Dialog open={!!cancelar} onOpenChange={v => { if (!v && !cancelarM.isPending) setCancelar(null); }}><DialogContent><DialogHeader><DialogTitle>Cancelar lançamento</DialogTitle><DialogDescription>{cancelar?.descricao} · {formatBRL(cancelar?.valor)}</DialogDescription></DialogHeader><Label htmlFor="cancelar-acordo-motivo">Motivo</Label><Textarea id="cancelar-acordo-motivo" value={motivo} onChange={e => setMotivo(e.target.value)} /><DialogFooter><Button variant="outline" disabled={cancelarM.isPending} onClick={() => setCancelar(null)}>Voltar</Button><Button variant="destructive" disabled={!motivo.trim() || !permitido || cancelarM.isPending} onClick={() => cancelarM.mutate()}>{cancelarM.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Cancelar lançamento</Button></DialogFooter></DialogContent></Dialog>
    <style>{`@media(max-width:640px){table:has(.consignado-acordo-linha),table:has(.consignado-acordo-linha) tbody{display:block}table:has(.consignado-acordo-linha) thead{display:none}.consignado-acordo-linha{display:grid;grid-template-columns:1fr 1fr;padding:8px}.consignado-acordo-linha td{display:block;text-align:left}.consignado-acordo-linha td:before{content:attr(data-label);display:block;font-size:10px;opacity:.7}.consignado-acordo-linha td:nth-child(5){grid-column:1/-1}}`}</style>
  </section>;
}