import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { chamarEdge } from "@/lib/pedidos/edgePagamento";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodProduto } from "@/components/produto/CodProduto";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { formatBRL } from "@/lib/format-currency";

interface PreviaBonificacao { ok: boolean; centro: string; cfop: string; valor: number; observacao: string; destinatario: string; transmite_automatico: boolean; itens: { sku: string; descricao: string; quantidade: number; valor_unitario: number; valor_total: number }[] }
interface RespostaGerar { ok: boolean; status?: string; numero?: string | null; erro?: string }

/** Situação da NF de bonificação de um lançamento de produto efetivado: link quando já existe, botão quando não. */
export function NfBonificacaoLancamento({ lancamentoId, nfId }: { lancamentoId: string; nfId: string | null }) {
  const [abrir, setAbrir] = useState(false);
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.enviar_bling");
  const q = useQuery({ queryKey: ["consignado-nf-bonificacao", lancamentoId, nfId], queryFn: async () => {
    const db = supabase as any;
    const [nf, reserva] = await Promise.all([
      nfId ? db.from("nfs_emitidas").select("id,numero,situacao").eq("id", nfId).maybeSingle() : Promise.resolve({ data: null, error: null }),
      db.from("consignado_bonificacao_nf").select("status,numero,erro").eq("lancamento_id", lancamentoId).maybeSingle(),
    ]);
    if (nf.error) throw new Error(nf.error.message);
    if (reserva.error) throw new Error(reserva.error.message);
    return { nf: nf.data as { id: string; numero: string | null; situacao: string } | null, reserva: reserva.data as { status: string; numero: string | null; erro: string | null } | null };
  } });
  if (q.isLoading) return <Loader2 className="h-3 w-3 animate-spin" />;
  if (q.error) return <span role="alert" className="text-xs text-destructive">{(q.error as Error).message}</span>;
  const { nf, reserva } = q.data!;
  if (nf) return <Link className="inline-flex items-center gap-1 text-xs underline" to={`/administrativo/contabilidade/nfs-venda?aba=notas&nf_busca=${encodeURIComponent(nf.numero ?? "")}&nf_foco=${nf.id}`}>NF bonif. {nf.numero ?? "—"} · {nf.situacao}<ExternalLink className="h-3 w-3 shrink-0" /></Link>;
  if (reserva && reserva.status !== "erro") return <Badge variant="outline" className="whitespace-normal text-xs">NF bonif. {reserva.numero ?? "—"} · {reserva.status === "gerando" ? "gerando" : reserva.status === "transmitida" ? "transmitida" : "rascunho no Bling"}</Badge>;
  return <>
    {reserva?.erro && <span role="alert" className="block text-xs text-destructive">{reserva.erro}</span>}
    <Button variant="outline" size="sm" className="h-auto whitespace-normal text-xs" disabled={!permitido} onClick={() => setAbrir(true)}>Emitir NF de bonificação</Button>
    {abrir && <EmitirNfBonificacaoDialog lancamentoId={lancamentoId} fechar={() => setAbrir(false)} />}
  </>;
}

export function EmitirNfBonificacaoDialog({ lancamentoId, fechar }: { lancamentoId: string; fechar: () => void }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.enviar_bling");
  const previa = useQuery({ queryKey: ["consignado-nf-bonificacao-previa", lancamentoId], retry: false, enabled: permitido,
    queryFn: () => chamarEdge<PreviaBonificacao>("consignado-bonificacao-gerar-nf", { lancamento_id: lancamentoId, simular: true }) });
  const gerar = useMutation({ mutationFn: async () => {
    const r = await chamarEdge<RespostaGerar>("consignado-bonificacao-gerar-nf", { lancamento_id: lancamentoId });
    if (!r.ok) throw new Error(r.erro ?? "O Bling não confirmou a NF.");
    return r;
  }, onSuccess: async r => { await qc.invalidateQueries(); toast.success(`NF de bonificação ${r.numero ?? ""} criada · ${r.status === "transmitida" ? "transmitida" : "rascunho no Bling para conferência"}`); fechar(); },
    onError: (e: Error) => toast.error(e.message) });
  const p = previa.data;
  return <Dialog open onOpenChange={v => { if (!v && !gerar.isPending) fechar(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader><DialogTitle>Emitir NF de bonificação</DialogTitle><DialogDescription>Confira os itens antes de criar a NF no Bling. O estoque não é movido: a baixa já foi feita no consignado.</DialogDescription></DialogHeader>
    {!permitido && <p role="alert" className="text-sm text-destructive">Sem permissão para emitir NF.</p>}
    {previa.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Montando prévia…</p>}
    {previa.error && <p role="alert" className="text-sm text-destructive">{(previa.error as Error).message}</p>}
    {p && <div className="space-y-3">
      <p className="text-sm">Para <strong>{p.destinatario}</strong> · CFOP {p.cfop} · emitente {p.centro} · <strong>{formatBRL(p.valor)}</strong></p>
      <div className="border-y border-border bg-card"><Table className="w-full table-fixed"><TableHeader><TableRow><TableHead>SKU</TableHead><TableHead>Descrição</TableHead><TableHead className="w-12">Qtd</TableHead><TableHead className="w-24 text-right">Unitário</TableHead><TableHead className="w-24 text-right">Total</TableHead></TableRow></TableHeader>
        <TableBody>{p.itens.map((i, n) => <TableRow key={`${i.sku}-${n}`}><TableCell className="break-all text-xs"><CodProduto chave={i.sku} /></TableCell><TableCell className="break-words text-xs">{i.descricao}</TableCell><TableCell className="text-xs">{i.quantidade}</TableCell><TableCell className="text-right text-xs">{formatBRL(i.valor_unitario)}</TableCell><TableCell className="text-right text-xs">{formatBRL(i.valor_total)}</TableCell></TableRow>)}</TableBody></Table></div>
      <p className="text-xs text-muted-foreground break-words">Observação: {p.observacao}</p>
      {!p.transmite_automatico && <p className="border-l-2 border-warning bg-warning/10 p-3 text-sm text-warning-strong">A NF fica como rascunho no Bling para a Escrita conferir antes de transmitir.</p>}
    </div>}
    <DialogFooter><Button variant="outline" disabled={gerar.isPending} onClick={fechar}>Cancelar</Button><Button disabled={!permitido || !p || gerar.isPending} onClick={() => gerar.mutate()}>{gerar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Confirmar e criar NF</Button></DialogFooter>
  </DialogContent></Dialog>;
}
