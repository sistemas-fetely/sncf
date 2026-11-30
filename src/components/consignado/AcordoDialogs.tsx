import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CodProduto } from "@/components/produto/CodProduto";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { itensNfParceiro } from "./acordoComplemento";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { hojeISO } from "@/lib/data";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { conferirRespostaAcordo, lerListaConsignado, tiposAcordo, validarItensAcordo, valorProdutos, type AcordoSaldo } from "./acordos";

interface DialogProps { aberto: boolean; fechar: () => void }
export function AcordoDialog({ aberto, fechar, parceiroId, acordo }: DialogProps & { parceiroId: string; acordo: AcordoSaldo | null }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.consignado_contrato_gerir");
  const [tipo, setTipo] = useState("marketing");
  const [descricao, setDescricao] = useState("");
  const [teto, setTeto] = useState("");
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [obs, setObs] = useState("");
  useEffect(() => {
    if (!aberto) return;
    setTipo(acordo?.tipo ?? "marketing"); setDescricao(acordo?.descricao ?? "");
    setTeto(acordo ? String(acordo.valor_teto) : ""); setInicio(acordo?.vigencia_inicio ?? hojeISO());
    setFim(acordo?.vigencia_fim ?? ""); setObs(acordo?.observacao ?? "");
  }, [aberto, acordo]);
  const salvar = useMutation({
    mutationFn: async () => {
      if (!permitido) throw new Error("Sem permissão para gerir acordos.");
      if (!descricao.trim()) throw new Error("Descreva o acordo.");
      if (!Number.isFinite(Number(teto)) || Number(teto) <= 0) throw new Error("Teto do acordo deve ser maior que zero.");
      if (inicio && fim && fim < inicio) throw new Error("O fim da vigência deve ser igual ou posterior ao início.");
      const { data, error } = await (supabase as any).rpc("fn_consignado_acordo_salvar", {
        p_parceiro_id: parceiroId, p_tipo: tipo, p_descricao: descricao.trim(), p_valor_teto: Number(teto),
        p_vigencia_inicio: inicio || null, p_vigencia_fim: fim || null, p_observacao: obs.trim() || null, p_acordo_id: acordo?.acordo_id ?? null,
      });
      if (error) throw new Error(error.message);
      conferirRespostaAcordo(data);
    },
    onSuccess: async () => { await qc.invalidateQueries(); toast.success("Acordo salvo"); fechar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return <Dialog open={aberto} onOpenChange={v => { if (!v && !salvar.isPending) fechar(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
    <DialogHeader><DialogTitle>{acordo ? "Editar acordo" : "Novo acordo"}</DialogTitle><DialogDescription>Investimento no parceiro</DialogDescription></DialogHeader>
    <form onSubmit={e => { e.preventDefault(); salvar.mutate(); }} className="space-y-4">
      <div className="space-y-1"><Label>Tipo</Label><Select value={tipo} onValueChange={setTipo}><SelectTrigger aria-label="Tipo de acordo"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(tiposAcordo).map(([v, r]) => <SelectItem key={v} value={v}>{r}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="acordo-descricao">Descrição</Label><Input id="acordo-descricao" value={descricao} onChange={e => setDescricao(e.target.value)} required /></div>
      <div className="space-y-1"><Label htmlFor="acordo-teto">Teto (R$)</Label><Input id="acordo-teto" type="number" min="0.01" step="0.01" value={teto} onChange={e => setTeto(e.target.value)} required /></div>
      <div className="grid grid-cols-2 gap-3"><div className="space-y-1"><Label htmlFor="acordo-inicio">Vigência início</Label><Input id="acordo-inicio" type="date" value={inicio} onChange={e => setInicio(e.target.value)} /></div><div className="space-y-1"><Label htmlFor="acordo-fim">Vigência fim</Label><Input id="acordo-fim" type="date" value={fim} onChange={e => setFim(e.target.value)} /></div></div>
      <div className="space-y-1"><Label htmlFor="acordo-observacao">Observação</Label><Textarea id="acordo-observacao" value={obs} onChange={e => setObs(e.target.value)} /></div>
      <DialogFooter><Button type="button" variant="outline" disabled={salvar.isPending} onClick={fechar}>Cancelar</Button><Button type="submit" disabled={!permitido || salvar.isPending}>{salvar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar acordo</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}

interface NotaParceiro { id: string; nf_numero: string | null; nf_data_emissao: string | null; valor: number | null; natureza_operacao?: string | null; itens?: unknown }
interface LinhaProduto { sku: string; quantidade: string; valor_unitario: string }
const linhaVazia = (): LinhaProduto => ({ sku: "", quantidade: "", valor_unitario: "" });

function SkuAcordo({ valor, mudar, indice }: { valor: string; mudar: (v: string) => void; indice: number }) {
  const [termo, setTermo] = useState(valor);
  const [busca, setBusca] = useState(valor);
  const [mostrar, setMostrar] = useState(false);
  useEffect(() => { setTermo(valor); }, [valor]);
  useEffect(() => { const timer = setTimeout(() => setBusca(termo), 300); return () => clearTimeout(timer); }, [termo]);
  const q = useQuery({
    queryKey: ["consignado-acordo-produtos", busca], enabled: mostrar && busca.trim().length >= 2,
    queryFn: async () => {
      const t = busca.trim().replace(/[%,()]/g, " ");
      const { data, error } = await supabase.from("sncf_produtos").select("sku,nome_completo,nome_comercial")
        .or(`sku.ilike.%${t}%,nome_completo.ilike.%${t}%,nome_comercial.ilike.%${t}%`).order("sku").limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });
  return <div className="space-y-1 min-w-0"><Label htmlFor={`acordo-sku-${indice}`}>SKU</Label><Input id={`acordo-sku-${indice}`} value={termo} placeholder="Buscar SKU ou produto" onFocus={() => setMostrar(true)} onChange={e => { setTermo(e.target.value); mudar(e.target.value); setMostrar(true); }} />
    {mostrar && busca.length >= 2 && <div className="max-h-40 overflow-y-auto border border-border bg-popover">
      {q.error ? <p className="p-2 text-xs text-destructive">{q.error.message}</p> : q.isFetching ? <Loader2 className="m-2 h-4 w-4 animate-spin" /> : q.data?.length ? q.data.map(p => <Button key={p.sku} type="button" variant="ghost" className="h-auto w-full justify-start whitespace-normal text-left text-xs" onClick={() => { if (!p.sku) return; setTermo(p.sku); mudar(p.sku); setMostrar(false); }}><span><CodProduto chave={p.sku} /> · {p.nome_completo ?? p.nome_comercial}</span></Button>) : <p className="p-2 text-xs text-muted-foreground">Nenhum produto encontrado.</p>}
    </div>}
  </div>;
}

export function LancamentoAcordoDialog({ aberto, fechar, parceiroId, acordo }: DialogProps & { parceiroId: string; acordo: AcordoSaldo }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.consignado_contrato_gerir");
  const [tipo, setTipo] = useState("dinheiro"); const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState(""); const [dataLancamento, setData] = useState(hojeISO());
  const [nf, setNf] = useState("nenhuma"); const [linhas, setLinhas] = useState<LinhaProduto[]>([linhaVazia()]);
  const [nfDevolucao, setNfDevolucao] = useState("");
  useEffect(() => { if (aberto) { setTipo("dinheiro"); setValor(""); setDescricao(""); setData(hojeISO()); setNf("nenhuma"); setNfDevolucao(""); setLinhas([linhaVazia()]); } }, [aberto]);
  const notasQ = useQuery({
    queryKey: ["consignado-acordo-nfs-disponiveis", parceiroId], enabled: aberto && tipo === "dinheiro",
    queryFn: () => lerListaConsignado<NotaParceiro>((inicio, fim) => (supabase as any).from("nfs_stage")
      .select("id,nf_numero,nf_data_emissao,valor").eq("parceiro_id", parceiroId)
      .in("destino_codigo", ["a_classificar", "despesa"]).eq("status", "nao_vinculada")
      .order("nf_data_emissao", { ascending: false, nullsFirst: false }).order("id").range(inicio, fim)),
  });
  const devolucoesQ = useQuery({
    queryKey: ["consignado-acordo-nfs-devolucao", parceiroId], enabled: aberto && tipo === "nf_devolucao",
    queryFn: () => lerListaConsignado<NotaParceiro>((inicio, fim) => (supabase as any).from("nfs_stage")
      .select("id,nf_numero,nf_data_emissao,valor,natureza_operacao,itens").eq("parceiro_id", parceiroId)
      .ilike("natureza_operacao", "%DEV%").not("natureza_operacao", "ilike", "%SIMB%")
      .eq("status", "nao_vinculada").order("nf_data_emissao", { ascending: false, nullsFirst: false }).order("id").range(inicio, fim)),
  });
  const notaDevolucao = devolucoesQ.data?.find(n => n.id === nfDevolucao);
  const itens = linhas.map(l => ({ sku: l.sku, quantidade: Number(l.quantidade), valor_unitario: Number(l.valor_unitario) }));
  const total = tipo === "nf_devolucao" ? Number(notaDevolucao?.valor ?? 0) : tipo === "produto" ? valorProdutos(itens) : Number(valor || 0);
  const mudarLinha = (i: number, campo: keyof LinhaProduto, v: string) => setLinhas(p => p.map((l, j) => j === i ? { ...l, [campo]: v } : l));
  const lancar = useMutation({
    mutationFn: async () => {
      if (!permitido || acordo.status !== "ativo") throw new Error("Sem permissão ou acordo inativo.");
      if (tipo === "nf_devolucao") {
        if (!notaDevolucao) throw new Error("Escolha uma NF de devolução do parceiro.");
        const { data, error } = await (supabase as any).rpc("fn_consignado_acordo_lancar_nf_parceiro", {
          p_acordo_id: acordo.acordo_id, p_nfs_stage_id: notaDevolucao.id, p_descricao: descricao.trim() || null,
        });
        if (error) throw new Error(error.message);
        conferirRespostaAcordo(data);
        return;
      }
      if (!descricao.trim()) throw new Error("Descreva o lançamento.");
      if (!dataLancamento) throw new Error("Informe a data do lançamento.");
      const produtos = tipo === "produto" ? validarItensAcordo(itens) : null;
      if (!Number.isFinite(total) || total <= 0) throw new Error("Valor do lançamento deve ser maior que zero.");
      const { data, error } = await (supabase as any).rpc("fn_consignado_acordo_lancar", {
        p_acordo_id: acordo.acordo_id, p_tipo: tipo, p_valor: total, p_descricao: descricao.trim(),
        p_data: dataLancamento, p_nfs_stage_id: tipo === "dinheiro" && nf !== "nenhuma" ? nf : null, p_itens: produtos,
      });
      if (error) throw new Error(error.message);
      conferirRespostaAcordo(data);
    },
    onSuccess: async () => { await qc.invalidateQueries(); toast.success("Lançamento registrado"); fechar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return <Dialog open={aberto} onOpenChange={v => { if (!v && !lancar.isPending) fechar(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>Lançar investimento</DialogTitle><DialogDescription>{acordo.descricao} · Disponível {formatBRL(acordo.teto_disponivel)}</DialogDescription></DialogHeader>
    <form onSubmit={e => { e.preventDefault(); lancar.mutate(); }} className="space-y-4">
      <div className="space-y-1"><Label>Tipo</Label><Select value={tipo} onValueChange={setTipo}><SelectTrigger aria-label="Tipo de lançamento"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="dinheiro">Dinheiro</SelectItem><SelectItem value="produto">Produto</SelectItem><SelectItem value="nf_devolucao">NF de devolução do parceiro</SelectItem></SelectContent></Select></div>
      {tipo === "nf_devolucao" ? <div className="space-y-3">
        <Label>NF de devolução do parceiro</Label>
        <Select value={nfDevolucao} onValueChange={setNfDevolucao}><SelectTrigger aria-label="NF de devolução do parceiro" className="h-auto min-h-10 whitespace-normal text-left"><SelectValue placeholder="— escolher —" /></SelectTrigger><SelectContent>{devolucoesQ.data?.map(n => <SelectItem key={n.id} value={n.id} className="whitespace-normal">{n.nf_numero ?? "—"} · {formatDateBR(n.nf_data_emissao)} · {formatBRL(n.valor)} · {n.natureza_operacao}</SelectItem>)}</SelectContent></Select>
        {devolucoesQ.error && <p role="alert" className="text-sm text-destructive">{devolucoesQ.error.message}</p>}
        {devolucoesQ.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
        {!devolucoesQ.isLoading && !devolucoesQ.error && !devolucoesQ.data?.length && <p className="text-sm text-muted-foreground">Nenhuma NF de devolução disponível.</p>}
        {notaDevolucao && <div className="max-h-[40dvh] overflow-y-auto"><Table className="table-fixed w-full"><TableHeader><TableRow><TableHead className="w-20">Código do parceiro</TableHead><TableHead>Descrição</TableHead><TableHead className="w-10">Qtd</TableHead><TableHead className="w-20 text-right">Valor</TableHead></TableRow></TableHeader><TableBody>{itensNfParceiro(notaDevolucao.itens).map((i, j) => <TableRow key={j}><TableCell className="break-words text-xs">{i.codigo ?? "—"}</TableCell><TableCell className="break-words text-xs">{i.descricao ?? "—"}</TableCell><TableCell className="text-xs tabular-nums">{i.quantidade ?? "—"}</TableCell><TableCell className="text-right text-xs tabular-nums">{formatBRL(i.valor_total)}</TableCell></TableRow>)}</TableBody></Table></div>}
      </div> : tipo === "dinheiro" ? <>
        <div className="space-y-1"><Label>NF do parceiro (opcional)</Label><Select value={nf} onValueChange={v => { setNf(v); const nota = notasQ.data?.find(n => n.id === v); if (nota) { setValor(String(nota.valor ?? "")); if (nota.nf_data_emissao) setData(nota.nf_data_emissao); } }}><SelectTrigger aria-label="NF do parceiro" className="h-auto min-h-10 whitespace-normal"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="nenhuma">— sem NF —</SelectItem>{notasQ.data?.map(n => <SelectItem key={n.id} value={n.id}>NF {n.nf_numero ?? "—"} · {formatDateBR(n.nf_data_emissao)} · {formatBRL(n.valor)}</SelectItem>)}</SelectContent></Select>{notasQ.error && <p role="alert" className="text-xs text-destructive">{notasQ.error.message}</p>}{notasQ.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}</div>
        <div className="space-y-1"><Label htmlFor="lancamento-valor">Valor (R$)</Label><Input id="lancamento-valor" type="number" min="0.01" step="0.01" value={valor} onChange={e => setValor(e.target.value)} required /></div>
      </> : <>
        <div className="space-y-3">{linhas.map((l, i) => <div key={i} className="grid grid-cols-2 gap-2 border-b border-border pb-3 sm:grid-cols-[minmax(0,1fr)_100px_120px_36px]">
          <div className="col-span-2 sm:col-span-1"><SkuAcordo valor={l.sku} indice={i} mudar={v => mudarLinha(i, "sku", v)} /></div>
          <div className="space-y-1"><Label htmlFor={`acordo-qtd-${i}`}>Quantidade</Label><Input id={`acordo-qtd-${i}`} type="number" min="0.0001" step="any" value={l.quantidade} required onChange={e => mudarLinha(i, "quantidade", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor={`acordo-unitario-${i}`}>Valor unitário</Label><Input id={`acordo-unitario-${i}`} type="number" min="0" step="0.0001" value={l.valor_unitario} required onChange={e => mudarLinha(i, "valor_unitario", e.target.value)} /></div>
          <Button type="button" variant="ghost" size="icon" className="self-end" title="Remover produto" aria-label={`Remover produto ${i + 1}`} disabled={linhas.length === 1} onClick={() => setLinhas(p => p.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
        </div>)}</div>
        <Button type="button" variant="outline" size="sm" onClick={() => setLinhas(p => [...p, linhaVazia()])}><Plus className="h-4 w-4" />Adicionar produto</Button>
        <p className="text-sm text-warning">NF de bonificação pendente de modelo fiscal</p>
      </>}
      <div className="space-y-1"><Label htmlFor="lancamento-descricao">Descrição{tipo === "nf_devolucao" ? " (opcional)" : ""}</Label><Input id="lancamento-descricao" value={descricao} onChange={e => setDescricao(e.target.value)} required={tipo !== "nf_devolucao"} /></div>
      {tipo !== "nf_devolucao" && <div className="space-y-1"><Label htmlFor="lancamento-data">Data</Label><Input id="lancamento-data" type="date" value={dataLancamento} onChange={e => setData(e.target.value)} required /></div>}
      <p className="text-base font-medium tabular-nums">Total: {formatBRL(total)}</p>
      <DialogFooter><Button type="button" variant="outline" disabled={lancar.isPending} onClick={fechar}>Cancelar</Button><Button type="submit" disabled={!permitido || lancar.isPending || (tipo === "nf_devolucao" && !notaDevolucao)}>{lancar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{tipo === "nf_devolucao" ? "Lançar NF" : "Lançar"}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}