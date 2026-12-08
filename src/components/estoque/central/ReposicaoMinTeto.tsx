import { CodProduto } from "@/components/produto/CodProduto";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, ChevronsUpDown, SlidersHorizontal, Trash2 } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatError } from "@/lib/format-error";
import { numeroOuNulo, validarMinTeto } from "@/lib/estoque/reposicaoMinTeto";
import type { LinhaReposicaoTabela } from "@/lib/estoque/reposicaoSpTabela";

const dataBR = (v: string | null | undefined) => v ? new Date(v).toLocaleDateString("pt-BR") : "";

function useGravarMinTeto() {
  const qc = useQueryClient();
  const depois = async (msg: string) => { toast.success(msg); await qc.invalidateQueries({ queryKey: ["reposicao-sp"] }); await qc.invalidateQueries({ queryKey: ["reposicao-regua"] }); };
  const falha = (e: unknown) => toast.error(formatError(e));
  const definir = useMutation({
    mutationFn: async (a: { skus: string[]; minimo: number | null; teto: number | null; motivo: string }) => {
      const { data, error } = await supabase.rpc("reposicao_excecao_definir", { p_skus: a.skus, p_minimo: a.minimo, p_teto: a.teto, p_motivo: a.motivo.trim() || null });
      if (error) throw error; return data;
    }, onSuccess: n => depois(`Mín/teto manual gravado em ${n} produto(s).`), onError: falha,
  });
  const remover = useMutation({
    mutationFn: async (skus: string[]) => { const { data, error } = await supabase.rpc("reposicao_excecao_remover", { p_skus: skus }); if (error) throw error; return data; },
    onSuccess: n => depois(`${n} produto(s) voltaram à régua.`), onError: falha,
  });
  return { definir, remover };
}

export function SeloMinTeto({ l }: { l: LinhaReposicaoTabela }) {
  if (l.excecao) return <Tooltip><TooltipTrigger asChild><Badge variant="outline" className="ml-1 px-1 py-0 text-[10px] font-normal">manual</Badge></TooltipTrigger><TooltipContent>{[l.excecao_motivo || "Sem motivo", dataBR(l.excecao_em)].filter(Boolean).join(" · ")}</TooltipContent></Tooltip>;
  if (l.regra_colecao) return <Tooltip><TooltipTrigger asChild><Badge variant="outline" className="ml-1 px-1 py-0 text-[10px] font-normal">coleção</Badge></TooltipTrigger><TooltipContent>{[l.colecao ?? "—", l.regra_colecao_classe ? (l.classe_rotulo ?? l.regra_colecao_classe) : "Todas", l.regra_colecao_motivo].filter(Boolean).join(" · ")}</TooltipContent></Tooltip>;
  if (l.excecao_vencida) return <Tooltip><TooltipTrigger asChild><Badge variant="secondary" className="ml-1 px-1 py-0 text-[10px] font-normal">régua</Badge></TooltipTrigger><TooltipContent>Exceção caiu: o produto mudou de classe</TooltipContent></Tooltip>;
  return null;
}

function FormMinTeto({ l, onFeito }: { l: LinhaReposicaoTabela; onFeito?: () => void }) {
  const { definir, remover } = useGravarMinTeto();
  const [min, setMin] = useState(String(l.minimo ?? "")); const [teto, setTeto] = useState(String(l.teto ?? "")); const [motivo, setMotivo] = useState(l.excecao ? l.excecao_motivo ?? "" : "");
  const erro = validarMinTeto(numeroOuNulo(min), numeroOuNulo(teto), { exigirAmbos: true });
  const ocupado = definir.isPending || remover.isPending;
  return <div className="space-y-2 text-xs">
    <div className="flex gap-2"><label className="flex-1">Mín<Input className="h-8 text-right tabular-nums" type="number" min={0} value={min} onChange={e => setMin(e.target.value)} /></label><label className="flex-1">Teto<Input className="h-8 text-right tabular-nums" type="number" min={0} value={teto} onChange={e => setTeto(e.target.value)} /></label></div>
    <Input className="h-8" placeholder="Motivo (opcional)" value={motivo} onChange={e => setMotivo(e.target.value)} />
    {erro && <p className="text-destructive">{erro}</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={!!erro || ocupado} onClick={() => definir.mutate({ skus: [l.sku], minimo: numeroOuNulo(min), teto: numeroOuNulo(teto), motivo }, { onSuccess: onFeito })}>Salvar</Button>
      {l.excecao && <Button size="sm" variant="outline" disabled={ocupado} onClick={() => remover.mutate([l.sku], { onSuccess: onFeito })}>Voltar à régua ({(l.regra_colecao ? l.colecao_minimo : l.regua_minimo) ?? "—"}/{(l.regra_colecao ? l.colecao_teto : l.regua_teto) ?? "—"})</Button>}
    </div>
  </div>;
}

export function CelulaMinTeto({ l }: { l: LinhaReposicaoTabela }) {
  const [aberto, setAberto] = useState(false);
  return <Popover open={aberto} onOpenChange={setAberto}>
    <PopoverTrigger asChild><button type="button" className="tabular-nums underline decoration-dotted underline-offset-2 hover:text-primary" aria-label={`Editar mín/teto de ${l.sku}`}>{l.minimo ?? "—"}/{l.teto ?? "—"}</button></PopoverTrigger>
    <PopoverContent className="w-64" align="end">{aberto && <FormMinTeto l={l} onFeito={() => setAberto(false)} />}</PopoverContent>
  </Popover>;
}

export function DialogoMinTetoMassa({ skus, open, onOpenChange }: { skus: string[]; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { definir, remover } = useGravarMinTeto();
  const [min, setMin] = useState(""); const [teto, setTeto] = useState(""); const [motivo, setMotivo] = useState("");
  const erro = validarMinTeto(numeroOuNulo(min), numeroOuNulo(teto));
  const ocupado = definir.isPending || remover.isPending;
  const fechar = () => { onOpenChange(false); setMin(""); setTeto(""); setMotivo(""); };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-sm">
    <DialogHeader><DialogTitle>Mín/Teto dos selecionados</DialogTitle><DialogDescription>{skus.length} produto(s) serão afetados. Campo vazio mantém o valor atual.</DialogDescription></DialogHeader>
    <div className="space-y-2 text-sm">
      <div className="flex gap-2"><label className="flex-1">Mín<Input type="number" min={0} value={min} onChange={e => setMin(e.target.value)} /></label><label className="flex-1">Teto<Input type="number" min={0} value={teto} onChange={e => setTeto(e.target.value)} /></label></div>
      <Input placeholder="Motivo (opcional)" value={motivo} onChange={e => setMotivo(e.target.value)} />
      {erro && (min || teto) && <p className="text-xs text-destructive">{erro}</p>}
    </div>
    <DialogFooter className="gap-2">
      <Button variant="outline" disabled={ocupado || !skus.length} onClick={() => remover.mutate(skus, { onSuccess: fechar })}>Voltar à régua</Button>
      <Button disabled={!!erro || ocupado || !skus.length} onClick={() => definir.mutate({ skus, minimo: numeroOuNulo(min), teto: numeroOuNulo(teto), motivo }, { onSuccess: fechar })}>Salvar</Button>
    </DialogFooter>
  </DialogContent></Dialog>;
}

type Regua = { classe: string; rotulo: string; minimo: number; teto: number; teto_mais_inner: boolean; ordem: number };

function LinhaRegua({ r }: { r: Regua }) {
  const qc = useQueryClient();
  const [min, setMin] = useState(String(r.minimo)); const [teto, setTeto] = useState(String(r.teto)); const [inner, setInner] = useState(r.teto_mais_inner);
  const erro = validarMinTeto(numeroOuNulo(min), inner ? numeroOuNulo(min) : numeroOuNulo(teto), { exigirAmbos: true });
  const salvar = useMutation({
    mutationFn: async () => { const { error } = await supabase.rpc("reposicao_regua_atualizar", { p_classe: r.classe, p_minimo: numeroOuNulo(min)!, p_teto: numeroOuNulo(teto) ?? numeroOuNulo(min)!, p_teto_mais_inner: inner }); if (error) throw error; },
    onSuccess: async () => { toast.success(`Régua de ${r.rotulo} salva.`); await qc.invalidateQueries({ queryKey: ["reposicao-regua"] }); await qc.invalidateQueries({ queryKey: ["reposicao-sp"] }); },
    onError: e => toast.error(formatError(e)),
  });
  return <tr className="border-t">
    <td className="p-2">{r.rotulo}</td>
    <td className="p-2"><Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} value={min} onChange={e => setMin(e.target.value)} aria-label={`Mínimo ${r.rotulo}`} /></td>
    <td className="p-2"><Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} disabled={inner} value={teto} onChange={e => setTeto(e.target.value)} aria-label={`Teto ${r.rotulo}`} /></td>
    <td className="p-2"><Switch checked={inner} onCheckedChange={setInner} aria-label={`Teto = mín + inner ${r.rotulo}`} /></td>
    <td className="p-2"><Button size="sm" variant="outline" disabled={!!erro || salvar.isPending} title={erro ?? undefined} onClick={() => salvar.mutate()}>Salvar</Button></td>
  </tr>;
}

type RegraColecao = { id: string; colecao: string; classe: string | null; minimo: number; teto: number; teto_mais_inner: boolean; motivo: string | null };

function useSalvarRegraColecao() {
  const qc = useQueryClient();
  const invalidar = async () => { await qc.invalidateQueries({ queryKey: ["reposicao-colecao-regra"] }); await qc.invalidateQueries({ queryKey: ["reposicao-sp"] }); };
  const salvar = useMutation({
    mutationFn: async (a: { colecao: string; classe: string | null; minimo: number; teto: number; inner: boolean; motivo: string | null }) => {
      const { data, error } = await supabase.rpc("reposicao_colecao_regra_salvar", { p_colecao: a.colecao, p_classe: a.classe ?? "", p_minimo: a.minimo, p_teto: a.teto, p_teto_mais_inner: a.inner, p_motivo: a.motivo ?? "" });
      if (error) throw error; return data;
    }, onSuccess: async () => { toast.success("Régua da coleção salva."); await invalidar(); }, onError: e => toast.error(formatError(e)),
  });
  const remover = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.rpc("reposicao_colecao_regra_remover", { p_id: id }); if (error) throw error; },
    onSuccess: async () => { toast.success("Regra da coleção removida."); await invalidar(); }, onError: e => toast.error(formatError(e)),
  });
  return { salvar, remover };
}

function LinhaRegraColecao({ r, rotuloClasse, afetados }: { r: RegraColecao; rotuloClasse: string; afetados: number }) {
  const { salvar, remover } = useSalvarRegraColecao();
  const [min, setMin] = useState(String(r.minimo)); const [teto, setTeto] = useState(String(r.teto)); const [inner, setInner] = useState(r.teto_mais_inner);
  const erro = validarMinTeto(numeroOuNulo(min), inner ? numeroOuNulo(min) : numeroOuNulo(teto), { exigirAmbos: true });
  const nome = `${r.colecao} · ${rotuloClasse}`;
  return <tr className="border-t">
    <td className="p-2">{r.colecao}</td><td className="p-2">{rotuloClasse}</td>
    <td className="p-2"><Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} value={min} onChange={e => setMin(e.target.value)} aria-label={`Mínimo ${nome}`} /></td>
    <td className="p-2"><Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} disabled={inner} value={teto} onChange={e => setTeto(e.target.value)} aria-label={`Teto ${nome}`} /></td>
    <td className="p-2"><Switch checked={inner} onCheckedChange={setInner} aria-label={`Teto = mín + inner ${nome}`} /></td>
    <td className="p-2 tabular-nums text-muted-foreground">{afetados}</td>
    <td className="p-2"><div className="flex gap-1">
      <Button size="sm" variant="outline" disabled={!!erro || salvar.isPending} title={erro ?? undefined} onClick={() => salvar.mutate({ colecao: r.colecao, classe: r.classe, minimo: numeroOuNulo(min)!, teto: numeroOuNulo(teto) ?? numeroOuNulo(min)!, inner, motivo: r.motivo })}>Salvar</Button>
      <AlertDialog><AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="h-8 w-8 p-0" disabled={remover.isPending} aria-label={`Remover regra ${nome}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Remover regra da coleção?</AlertDialogTitle><AlertDialogDescription>{nome}: {afetados} produto(s) voltam à régua da classe.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><AlertDialogAction onClick={() => remover.mutate(r.id)}>Remover</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div></td>
  </tr>;
}

function NovaRegraColecao({ linhas }: { linhas: LinhaReposicaoTabela[] }) {
  const { salvar } = useSalvarRegraColecao();
  const [abreCol, setAbreCol] = useState(false);
  const [colecao, setColecao] = useState(""); const [classe, setClasse] = useState("__todas");
  const [min, setMin] = useState(""); const [teto, setTeto] = useState(""); const [inner, setInner] = useState(false);
  const colecoes = useMemo(() => {
    const m = new Map<string, number>();
    linhas.forEach(l => { if (l.colecao) m.set(l.colecao, (m.get(l.colecao) ?? 0) + 1); });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR"));
  }, [linhas]);
  const classes = useMemo(() => {
    const m = new Map<string, string>();
    linhas.forEach(l => { if (l.colecao === colecao && l.classe) m.set(l.classe, l.classe_rotulo ?? l.classe); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  }, [linhas, colecao]);
  const classeSel = classe === "__todas" ? null : classe;
  const afeta = colecao ? linhas.filter(l => l.colecao === colecao && (!classeSel || l.classe === classeSel) && !l.excecao).length : 0;
  const erro = validarMinTeto(numeroOuNulo(min), inner ? numeroOuNulo(min) : numeroOuNulo(teto), { exigirAmbos: true });
  const limpar = () => { setColecao(""); setClasse("__todas"); setMin(""); setTeto(""); setInner(false); };
  return <div className="space-y-2 rounded-md border p-2 text-xs">
    <p className="font-medium">Nova regra</p>
    <div className="flex flex-wrap items-end gap-2">
      <Popover open={abreCol} onOpenChange={setAbreCol}><PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={abreCol} className="h-8 w-44 justify-between text-xs font-normal">{colecao || "Coleção…"}<ChevronsUpDown className="ml-1 h-3 w-3 opacity-50" /></Button>
      </PopoverTrigger><PopoverContent className="w-64 p-0" align="start"><Command>
        <CommandInput placeholder="Buscar coleção" className="h-8 text-xs" /><CommandList><CommandEmpty>Nenhuma coleção.</CommandEmpty><CommandGroup>
          {colecoes.map(([c, n]) => <CommandItem key={c} value={c} onSelect={() => { setColecao(c); setClasse("__todas"); setAbreCol(false); }} className="text-xs">
            <Check className={`mr-1 h-3 w-3 ${colecao === c ? "opacity-100" : "opacity-0"}`} /><span className="flex-1">{c}</span><span className="text-muted-foreground">{n}</span></CommandItem>)}
        </CommandGroup></CommandList></Command></PopoverContent></Popover>
      <Select value={classe} onValueChange={setClasse} disabled={!colecao}><SelectTrigger className="h-8 w-36 text-xs" aria-label="Classe da regra"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="__todas">Todas as classes</SelectItem>{classes.map(([c, r]) => <SelectItem key={c} value={c}>{r}</SelectItem>)}</SelectContent></Select>
      <Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} placeholder="Mín" value={min} onChange={e => setMin(e.target.value)} aria-label="Mínimo da nova regra" />
      <Input className="h-8 w-16 text-right tabular-nums" type="number" min={0} placeholder="Teto" disabled={inner} value={teto} onChange={e => setTeto(e.target.value)} aria-label="Teto da nova regra" />
      <label className="flex items-center gap-1"><Switch checked={inner} onCheckedChange={setInner} aria-label="Teto = mín + inner da nova regra" />mín + inner</label>
      <Button size="sm" disabled={!colecao || !!erro || salvar.isPending} title={erro ?? undefined} onClick={() => salvar.mutate({ colecao, classe: classeSel, minimo: numeroOuNulo(min)!, teto: numeroOuNulo(teto) ?? numeroOuNulo(min)!, inner, motivo: null }, { onSuccess: limpar })}>Adicionar</Button>
    </div>
    {colecao && <p className="text-muted-foreground">Afeta {afeta} produto(s).</p>}
  </div>;
}

function LinhaExcecao({ l }: { l: LinhaReposicaoTabela }) {
  return <li className="border-t py-2 text-xs"><div className="mb-1 flex flex-wrap items-center gap-1"><CodProduto chave={l.sku} /><span className="text-muted-foreground">{l.nome_comercial}</span><SeloMinTeto l={l} />{l.excecao && l.excecao_em && <span className="text-muted-foreground">· {dataBR(l.excecao_em)}</span>}</div><FormMinTeto key={`${l.sku}-${l.minimo}-${l.teto}-${l.excecao}`} l={l} /></li>;
}

export function BotaoRegua({ linhas }: { linhas: LinhaReposicaoTabela[] }) {
  const [aberto, setAberto] = useState(false); const [busca, setBusca] = useState("");
  const regua = useQuery({ queryKey: ["reposicao-regua"], enabled: aberto, queryFn: async () => {
    const { data, error } = await supabase.from("reposicao_regua").select("classe,rotulo,minimo,teto,teto_mais_inner,ordem").eq("ativo", true).order("ordem");
    if (error) throw error; return data as Regua[];
  } });
  const regrasCol = useQuery({ queryKey: ["reposicao-colecao-regra"], enabled: aberto, queryFn: async () => {
    const { data, error } = await supabase.from("reposicao_colecao_regra").select("id,colecao,classe,minimo,teto,teto_mais_inner,motivo").order("colecao").order("classe", { nullsFirst: true });
    if (error) throw error; return data as RegraColecao[];
  } });
  const rotuloClasse = (c: string | null) => c ? (regua.data?.find(r => r.classe === c)?.rotulo ?? c) : "Todas";
  const afetados = (r: RegraColecao) => linhas.filter(l => l.regra_colecao && l.colecao === r.colecao && (l.regra_colecao_classe ?? null) === (r.classe ?? null)).length;
  const lista = useMemo(() => {
    const t = busca.trim().toLocaleLowerCase("pt-BR");
    const base = t ? linhas.filter(l => [l.sku, l.cod_cadastro, l.nome_comercial].some(v => v?.toLocaleLowerCase("pt-BR").includes(t))) : linhas.filter(l => l.excecao);
    return [...base].sort((a, b) => Number(!!b.excecao) - Number(!!a.excecao)).slice(0, 50);
  }, [linhas, busca]);
  return <>
    <Button variant="outline" size="sm" className="h-9" onClick={() => setAberto(true)}><SlidersHorizontal className="mr-2 h-4 w-4" />Régua</Button>
    <Sheet open={aberto} onOpenChange={setAberto}><SheetContent className="w-full overflow-y-auto sm:max-w-xl">
      <SheetHeader><SheetTitle>Régua de reposição</SheetTitle></SheetHeader>
      <section className="mt-4 space-y-2"><h3 className="text-sm font-medium">Régua por classe</h3><p className="text-xs text-muted-foreground">Vale para todos os produtos da classe que não têm mín/teto manual.</p>
        {regua.error ? <p className="text-xs text-destructive">{formatError(regua.error)}</p> : <table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th className="p-2">Classe</th><th className="p-2">Mín</th><th className="p-2">Teto</th><th className="p-2">Teto = mín + inner</th><th /></tr></thead><tbody>{(regua.data ?? []).map(r => <LinhaRegua key={`${r.classe}-${r.minimo}-${r.teto}-${r.teto_mais_inner}`} r={r} />)}{regua.isLoading && <tr><td colSpan={5} className="p-2 text-muted-foreground">Carregando…</td></tr>}</tbody></table>}
      </section>
      <section className="mt-6 space-y-2"><h3 className="text-sm font-medium">Régua por coleção</h3><p className="text-xs text-muted-foreground">Vale para os produtos da coleção sem mín/teto manual. Classe específica vence 'Todas as classes'.</p>
        {regrasCol.error ? <p className="text-xs text-destructive">{formatError(regrasCol.error)}</p> : <table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th className="p-2">Coleção</th><th className="p-2">Classe</th><th className="p-2">Mín</th><th className="p-2">Teto</th><th className="p-2">Teto = mín + inner</th><th className="p-2">Produtos</th><th /></tr></thead><tbody>{(regrasCol.data ?? []).map(r => <LinhaRegraColecao key={`${r.id}-${r.minimo}-${r.teto}-${r.teto_mais_inner}`} r={r} rotuloClasse={rotuloClasse(r.classe)} afetados={afetados(r)} />)}{regrasCol.isLoading && <tr><td colSpan={7} className="p-2 text-muted-foreground">Carregando…</td></tr>}{regrasCol.data && !regrasCol.data.length && <tr><td colSpan={7} className="p-2 text-muted-foreground">Nenhuma regra por coleção.</td></tr>}</tbody></table>}
        <NovaRegraColecao linhas={linhas} />
      </section>
      <section className="mt-6 space-y-2"><h3 className="text-sm font-medium">Mín/Teto manual por produto</h3>
        <Input className="h-9" placeholder="Buscar código ou nome (todos os produtos)" value={busca} onChange={e => setBusca(e.target.value)} />
        {!lista.length ? <p className="text-xs text-muted-foreground">{busca ? "Nenhum produto encontrado." : "Nenhum produto com mín/teto manual."}</p> : <ul>{lista.map(l => <LinhaExcecao key={l.sku} l={l} />)}</ul>}
      </section>
    </SheetContent></Sheet>
  </>;
}
