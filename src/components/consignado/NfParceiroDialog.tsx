import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { chamarEdge } from "@/lib/pedidos/edgePagamento";
import { usePermissaoAcao } from "@/hooks/usePermissaoAcao";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodProduto } from "@/components/produto/CodProduto";
import { Loader2, Upload, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { EmitirNfBonificacaoDialog } from "./NfBonificacao";
import { lerAcordos, lerListaConsignado } from "./acordos";
import { escolhaCompleta, parametrosClassificacao, podeConfirmarNf, linhasPrevia, mensagemTrava, travasPrevia, type ClasseNfParceiro, type ItemNfParceiro, type PreviaNfParceiro } from "./nfParceiro";

interface Nota { id: string; nf_numero: string; nf_data_emissao: string | null; valor: number | null }
export function NfParceiroDialog({ parceiroId, stageInicial, classeInicial, fechar }: { parceiroId: string; stageInicial?: string; classeInicial?: ClasseNfParceiro; fechar: () => void }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcao("acao.consignado_ciclo_fechar");
  const [passo, setPasso] = useState(stageInicial ? 2 : 1);
  const [stageId, setStageId] = useState(stageInicial ?? "");
  const [origem, setOrigem] = useState("qive");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [classe, setClasse] = useState<ClasseNfParceiro>(classeInicial ?? "devolucao");
  const [centro, setCentro] = useState(""); const [acordo, setAcordo] = useState(""); const [acerto, setAcerto] = useState(""); const [motivo, setMotivo] = useState("");
  const [lancBonificacao, setLancBonificacao] = useState<string | null>(null); const [emitir, setEmitir] = useState(false);
  const escolha = { stageId, classe, centro, acordo, acerto, motivo };
  const notas = useQuery({ queryKey: ["consignado-nf-parceiro-origens", parceiroId], queryFn: () => lerListaConsignado<Nota>((a, b) => (supabase as any).from("nfs_stage").select("id,nf_numero,nf_data_emissao,valor").eq("parceiro_id", parceiroId).eq("status", "nao_vinculada").order("nf_data_emissao", { ascending: false }).order("id").range(a, b)) });
  const opcoes = useQuery({ queryKey: ["consignado-nf-parceiro-destinos", parceiroId], enabled: passo === 2, queryFn: async () => {
    const [centros, acordos, acertos] = await Promise.all([
      lerListaConsignado<{ codigo: string; nome: string }>((a, b) => (supabase as any).from("centro_distribuicao").select("codigo,nome").eq("ativo", true).order("ordem").order("id").range(a, b)),
      lerAcordos(parceiroId),
      lerListaConsignado<{ id: string; numero: string; status: string }>((a, b) => (supabase as any).from("consignado_acerto").select("id,numero,status").eq("parceiro_id", parceiroId).in("status", ["rascunho", "confirmado"]).order("competencia", { ascending: false }).order("id").range(a, b)),
    ]);
    return { centros, acordos: acordos.filter(a => a.status === "ativo"), acertos };
  } });
  const resolucao = useQuery({ queryKey: ["consignado-nf-parceiro-itens", stageId], enabled: passo === 2 && !!stageId, queryFn: async () => {
    const { data, error } = await (supabase as any).rpc("fn_consignado_nf_parceiro_itens", { p_stage_id: stageId });
    if (error) throw new Error(error.message);
    if (data.parceiro_id !== parceiroId) throw new Error("NF pertence a outro parceiro.");
    return data as { nf_numero: string; itens: ItemNfParceiro[]; nao: unknown[] };
  } });
  const previa = useQuery({ queryKey: ["consignado-nf-parceiro-previa", escolha], enabled: passo === 2 && escolhaCompleta(escolha) && permitido && !!resolucao.data && !opcoes.isFetching, retry: false, queryFn: async () => {
    const { data, error } = await (supabase as any).rpc("fn_consignado_nf_parceiro_classificar", parametrosClassificacao(escolha, true));
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Prévia não devolvida pelo banco.");
    return data as PreviaNfParceiro;
  } });
  const saldos = useQuery({ queryKey: ["consignado-nf-parceiro-saldos", parceiroId], enabled: passo === 2, queryFn: () => lerListaConsignado<{ sku: string; saldo: number }>((a, b) => (supabase as any).from("vw_consignado_estoque_parceiro").select("sku,saldo").eq("parceiro_id", parceiroId).order("sku").range(a, b)) });
  const upload = useMutation({ mutationFn: async () => {
    if (!permitido || !arquivo) throw new Error("Escolha o PDF da NF.");
    const base64 = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onerror = () => reject(new Error("Não foi possível ler o PDF.")); r.onload = () => resolve(String(r.result).split(",")[1]); r.readAsDataURL(arquivo); });
    const r = await chamarEdge<{ ok: boolean; id: string; ja_existia?: boolean }>("ler-nf-parceiro-pdf", { parceiro_id: parceiroId, arquivo_base64: base64, mime_type: "application/pdf", nome_arquivo: arquivo.name });
    if (!r.id) throw new Error("Leitura não devolveu a NF.");
    return r;
  }, onSuccess: async r => { await qc.invalidateQueries(); setStageId(r.id); setPasso(2); toast.success(r.ja_existia ? "NF existente reconhecida" : "NF do parceiro lida"); }, onError: (e: Error) => toast.error(e.message) });
  const confirmar = useMutation({ mutationFn: async () => {
    if (!permitido || previa.isFetching || !podeConfirmarNf(previa.data) || resolucao.data?.nao.length) throw new Error("Resolva as travas antes de confirmar.");
    const { data, error } = await (supabase as any).rpc("fn_consignado_nf_parceiro_classificar", parametrosClassificacao(escolha, false));
    if (error) throw new Error(error.message);
    if (!podeConfirmarNf(data)) throw new Error(data?.erro ?? data?.error ?? data?.porque ?? (travasPrevia(data).map(mensagemTrava).join("; ") || "O banco não confirmou a classificação."));
    return data as PreviaNfParceiro;
  }, onSuccess: async r => { await qc.invalidateQueries(); toast.success(r.mensagem ?? `NF classificada${r.unidades != null ? ` · ${r.unidades} unidades` : ""}${r.valor != null ? ` · ${formatBRL(r.valor)}` : ""}`);
    if (classe !== "bonificacao") { fechar(); return; }
    const { data, error } = await (supabase as any).from("consignado_acordo_lancamento").select("id").eq("nfs_stage_id", stageId).eq("tipo", "produto").eq("status", "efetivado").is("nf_bonificacao_id", null).order("criado_em", { ascending: false }).limit(1).maybeSingle();
    if (error) { toast.error(error.message); fechar(); return; }
    if (data?.id) setLancBonificacao(data.id); else fechar();
  }, onError: (e: Error) => toast.error(e.message) });
  const ocupado = upload.isPending || confirmar.isPending;
  const travas = [...(resolucao.data?.nao ?? []), ...travasPrevia(previa.data)];
  const linhas = previa.data ? linhasPrevia(previa.data, resolucao.data?.itens ?? []) : resolucao.data?.itens ?? [];
  const erro = notas.error ?? opcoes.error ?? resolucao.error ?? previa.error ?? saldos.error;
  if (emitir && lancBonificacao) return <EmitirNfBonificacaoDialog lancamentoId={lancBonificacao} fechar={fechar} />;
  if (lancBonificacao) return <Dialog open onOpenChange={v => { if (!v) fechar(); }}><DialogContent className="sm:max-w-md">
    <DialogHeader><DialogTitle>Bonificação lançada</DialogTitle><DialogDescription>A baixa de estoque no parceiro foi feita. Falta a NF de bonificação da Fetely.</DialogDescription></DialogHeader>
    <DialogFooter><Button variant="outline" onClick={fechar}>Depois</Button><Button onClick={() => setEmitir(true)}>Emitir NF de bonificação agora</Button></DialogFooter>
  </DialogContent></Dialog>;
  return <Dialog open onOpenChange={v => { if (!v && !ocupado) fechar(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader><DialogTitle>Lançar NF do parceiro</DialogTitle><DialogDescription>{passo === 1 ? "1 · Origem" : `2 · Classificação${resolucao.data ? ` · NF ${resolucao.data.nf_numero}` : ""}`}</DialogDescription></DialogHeader>
    {passo === 1 ? <div className="space-y-4">
      <RadioGroup value={origem} onValueChange={setOrigem} className="flex flex-wrap gap-4">{[["qive", "NF capturada pela Qive"], ["pdf", "PDF da NF do parceiro"]].map(([v, l]) => <Label key={v} className="flex items-center gap-2"><RadioGroupItem value={v} />{l}</Label>)}</RadioGroup>
      {origem === "qive" ? <><Select value={stageId} onValueChange={setStageId}><SelectTrigger aria-label="NF capturada" className="h-auto min-h-10"><SelectValue placeholder="Escolher NF" /></SelectTrigger><SelectContent>{notas.data?.map(n => <SelectItem key={n.id} value={n.id}>NF {n.nf_numero} · {formatDateBR(n.nf_data_emissao)} · {formatBRL(n.valor)}</SelectItem>)}</SelectContent></Select>{notas.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}{!notas.isLoading && !notas.error && !notas.data?.length && <p className="text-sm text-muted-foreground">Nenhuma NF não vinculada.</p>}</> : <Input aria-label="PDF da NF do parceiro" type="file" accept="application/pdf,.pdf" disabled={ocupado} onChange={e => setArquivo(e.target.files?.[0] ?? null)} />}
    </div> : <div className="space-y-4">
      <RadioGroup value={classe} onValueChange={v => setClasse(v as ClasseNfParceiro)} disabled={ocupado} className="flex flex-wrap gap-4">{[["devolucao", "Devolução real"], ["bonificacao", "Bonificação"], ["retorno_simbolico", "Retorno simbólico"]].map(([v, l]) => <Label key={v} className="flex items-center gap-2"><RadioGroupItem value={v} />{l}</Label>)}</RadioGroup>
      <div className="space-y-2"><Label>{classe === "devolucao" ? "Centro destino" : classe === "bonificacao" ? "Acordo ativo" : "Acerto aberto"}</Label><Select value={classe === "devolucao" ? centro : classe === "bonificacao" ? acordo : acerto} onValueChange={classe === "devolucao" ? setCentro : classe === "bonificacao" ? setAcordo : setAcerto} disabled={ocupado}><SelectTrigger aria-label="Destino da classificação"><SelectValue placeholder="Escolher" /></SelectTrigger><SelectContent>{classe === "devolucao" ? opcoes.data?.centros.map(c => <SelectItem key={c.codigo} value={c.codigo}>{c.nome} · {c.codigo}</SelectItem>) : classe === "bonificacao" ? opcoes.data?.acordos.map(a => <SelectItem key={a.acordo_id} value={a.acordo_id}>{a.descricao} · {formatBRL(a.teto_disponivel)}</SelectItem>) : opcoes.data?.acertos.map(a => <SelectItem key={a.id} value={a.id}>{a.numero} · {a.status}</SelectItem>)}</SelectContent></Select></div>
      {classe === "bonificacao" && <p className="border-l-2 border-warning bg-warning/10 p-3 text-sm text-warning-strong">Fiscal: NF de bonificação da Fetely fica pendente até a Escrita confirmar o CFOP</p>}
      <Label htmlFor="nf-parceiro-motivo">Motivo (opcional)</Label><Textarea id="nf-parceiro-motivo" value={motivo} disabled={ocupado} onChange={e => setMotivo(e.target.value)} />
      {(resolucao.isFetching || previa.isFetching || opcoes.isLoading) && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Conferindo prévia…</p>}
      <div className="border-y border-border bg-card"><Table className="w-full table-fixed"><TableHeader><TableRow><TableHead>SKU</TableHead><TableHead>Descrição</TableHead><TableHead className="w-12">Qtd</TableHead><TableHead className="w-20">Saldo no parceiro</TableHead><TableHead className="w-20 text-right">Valor</TableHead></TableRow></TableHeader><TableBody>{linhas.map((i, n) => <TableRow className="nf-parceiro-previa-linha" key={`${i.sku}-${n}`}><TableCell data-label="SKU" className="break-all text-xs"><CodProduto chave={i.sku} /></TableCell><TableCell data-label="Descrição" className="break-words text-xs">{i.descricao ?? "—"}</TableCell><TableCell data-label="Qtd" className="text-xs">{i.quantidade ?? i.qtd}</TableCell><TableCell data-label="Saldo no parceiro" className="text-xs">{i.saldo_antes ?? saldos.data?.find(s => s.sku === i.sku)?.saldo ?? "—"}</TableCell><TableCell data-label="Valor" className="text-right text-xs">{formatBRL(i.valor_total)}</TableCell></TableRow>)}</TableBody></Table></div>
      {previa.data && <p className="text-sm tabular-nums">{previa.data.unidades != null && `${previa.data.unidades} unidades`}{previa.data.valor != null && ` · ${formatBRL(previa.data.valor)}`}{previa.data.centro && ` · ${previa.data.centro}`}</p>}
      {travas.map((t, n) => <p key={n} role="alert" className="text-sm text-destructive">{mensagemTrava(t)}</p>)}
      {previa.data?.ok === false && !travas.length && <p role="alert" className="text-sm text-destructive">{previa.data.porque ?? previa.data.erro ?? "Classificação bloqueada pelo banco."}</p>}
    </div>}
    {erro && <p role="alert" className="text-sm text-destructive">{erro.message}</p>}
    {!permitido && <p role="alert" className="text-sm text-destructive">Sem permissão para classificar NFs do parceiro.</p>}
    <DialogFooter>{passo === 2 && <Button variant="outline" disabled={ocupado} onClick={() => setPasso(1)}><ArrowLeft className="h-4 w-4" />Origem</Button>}<Button variant="outline" disabled={ocupado} onClick={fechar}>Cancelar</Button>{passo === 1 ? <Button disabled={!permitido || ocupado || (origem === "pdf" ? !arquivo : !stageId)} onClick={() => origem === "pdf" ? upload.mutate() : setPasso(2)}>{upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : origem === "pdf" ? <Upload className="h-4 w-4" /> : null}{origem === "pdf" ? "Ler PDF" : "Continuar"}</Button> : <Button disabled={!permitido || ocupado || previa.isFetching || !!erro || travas.length > 0 || !podeConfirmarNf(previa.data)} onClick={() => confirmar.mutate()}>{confirmar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Confirmar</Button>}</DialogFooter>
    <style>{`@media(max-width:640px){table:has(.nf-parceiro-previa-linha),table:has(.nf-parceiro-previa-linha) tbody{display:block}table:has(.nf-parceiro-previa-linha) thead{display:none}.nf-parceiro-previa-linha{display:grid;grid-template-columns:1fr 1fr 1fr;padding:8px}.nf-parceiro-previa-linha td{display:block;text-align:left}.nf-parceiro-previa-linha td:before{content:attr(data-label);display:block;font-size:10px;opacity:.7}.nf-parceiro-previa-linha td:nth-child(1){grid-column:1/-1}.nf-parceiro-previa-linha td:nth-child(2){grid-column:1/-1}}`}</style>
  </DialogContent></Dialog>;
}