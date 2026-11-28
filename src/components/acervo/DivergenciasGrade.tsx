// Divergências por célula (28/11/2026): reaproveita a grade sticky/checkbox da revisão diária.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Info, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { BotaoGuardado } from '@/components/acesso/BotaoGuardado';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { RodapePaginacao, DEFAULT_PAGE_SIZE } from '@/components/tabela/RodapePaginacao';
import { CodProduto } from '@/components/produto/CodProduto';
import { useEstadoTela } from '@/lib/navegacao';
import { formatError } from '@/lib/format-error';
import { mostrarCampoBling, rotulosCamposBling } from '@/lib/acervo/rotulosCamposBling';
import { chaveCelula, lotesCelulas, type CelulaDivergencia, type SistemaGrade } from '@/lib/acervo/divergenciasGrade';

type Resultado = { sku: string; status: string; erro?: string; bloqueios?: string[]; avisos?: string[]; de_para?: { campo: string; bling?: unknown; sncf?: unknown; shopify?: unknown; novo?: unknown }[] };
type Previa = { celulas: CelulaDivergencia[]; resultados: Resultado[] };

async function chamar(sistema: SistemaGrade, lote: ReturnType<typeof lotesCelulas>[number], aplicar: boolean) {
  const r = await supabase.functions.invoke(sistema === 'bling' ? 'bling-produto-sync' : 'corrigir-produto-shopify', {
    body: sistema === 'bling' ? { ...lote, acao: aplicar ? 'corrigir' : 'previa' } : { ...lote, dry_run: !aplicar },
  });
  if (r.error) {
    const contexto = (r.error as { context?: unknown }).context;
    const corpo = contexto instanceof Response ? await contexto.clone().json().catch(() => null) : null;
    throw new Error(corpo?.erro ? typeof corpo.erro === 'string' ? corpo.erro : JSON.stringify(corpo.erro) : r.error.message);
  }
  if (!r.data?.ok || !Array.isArray(r.data.resultados)) throw new Error(r.data?.erro ?? 'A correção não devolveu os resultados.');
  const resultados = r.data.resultados as Resultado[];
  for (const sku of lote.skus) if (!resultados.some(x => x.sku === sku)) throw new Error(`A correção não confirmou o SKU ${sku}.`);
  return resultados;
}

export function DivergenciasGrade({ sistema, filtrar, instrucao }: {
  sistema: SistemaGrade; filtrar: (c: CelulaDivergencia) => boolean; instrucao: (c: CelulaDivergencia) => string | null;
}) {
  const qc = useQueryClient();
  const [nav, setNav] = useEstadoTela({ pagina: 1 }, { prefixo: `grade-${sistema}` });
  const [tamanho, setTamanho] = useState<number>(DEFAULT_PAGE_SIZE);
  const [selecao, setSelecao] = useState<Set<string>>(new Set());
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [progresso, setProgresso] = useState<{ fase: string; feitas: number; total: number } | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['conciliacao-divergencia-celulas', sistema], queryFn: async () => {
    const out: CelulaDivergencia[] = [];
    for (let de = 0; ; de += 1000) {
      const r = await supabase.rpc('fn_conciliacao_divergencia_celulas', { p_sistema: sistema }).order('sku').order('campo').range(de, de + 999);
      if (r.error) throw r.error;
      if (!Array.isArray(r.data)) throw new Error('A consulta de células não devolveu uma lista.');
      out.push(...r.data);
      if (r.data.length < 1000) break;
    }
    return out;
  } });
  const todas = q.data ?? [];
  const recorte = todas.filter(filtrar);
  const colunas = [...new Set(recorte.map(c => c.campo))];
  const rotulo = (campo: string) => sistema === 'bling' ? rotulosCamposBling[campo] ?? campo : campo;
  const valor = (campo: string, v: unknown) => sistema === 'bling' ? mostrarCampoBling(campo, v) : v == null || v === '' ? '—' : ['Preço', 'Peso (g)'].includes(campo) && Number.isFinite(Number(v)) ? Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : String(v);
  const produtos = useMemo(() => {
    const mapa = new Map<string, CelulaDivergencia[]>();
    for (const c of recorte) { const cs = mapa.get(c.sku) ?? []; cs.push(c); mapa.set(c.sku, cs); }
    return [...mapa.values()].sort((a, b) => (a[0]?.cod_cadastro ?? a[0]?.sku ?? '').localeCompare(b[0]?.cod_cadastro ?? b[0]?.sku ?? '', 'pt-BR'));
  }, [recorte]);
  const selecionadas = todas.filter(c => selecao.has(chaveCelula(c)));
  const marcar = (cs: CelulaDivergencia[], sim: boolean) => setSelecao(old => { const n = new Set(old); for (const c of cs) { if (sim) n.add(chaveCelula(c)); else n.delete(chaveCelula(c)); } return n; });
  const checked = (cs: CelulaDivergencia[]) => cs.length > 0 && cs.every(c => selecao.has(chaveCelula(c))) ? true : cs.some(c => selecao.has(chaveCelula(c))) ? 'indeterminate' as const : false;
  const invalidar = () => Promise.all([qc.invalidateQueries({ queryKey: ['conciliacao-fila'] }), qc.invalidateQueries({ queryKey: ['conciliacao-divergencia-celulas'] })]);
  const executar = useMutation({ mutationFn: async ({ cs, aplicar }: { cs: CelulaDivergencia[]; aplicar: boolean }) => {
    setFalha(null);
    const lotes = lotesCelulas(cs, sistema), resultados: Resultado[] = [];
    for (let i = 0; i < lotes.length; i++) {
      setProgresso({ fase: aplicar ? 'Aplicando' : 'Comparando', feitas: i, total: lotes.length });
      const rs = await chamar(sistema, lotes[i], aplicar); resultados.push(...rs);
      if (aplicar) {
        const oks = new Set(rs.filter(r => ['ok', 'sem_diferenca', 'corrigido', 'sem_mudanca'].includes(r.status)).map(r => r.sku));
        marcar(cs.filter(c => oks.has(c.sku)), false);
      }
    }
    setProgresso({ fase: aplicar ? 'Aplicando' : 'Comparando', feitas: lotes.length, total: lotes.length });
    return resultados;
  }, onSuccess: async (rs, { cs, aplicar }) => {
    if (!aplicar) { setPrevia({ celulas: cs, resultados: rs }); return; }
    const erros = rs.filter(r => !['ok', 'sem_diferenca', 'corrigido', 'sem_mudanca'].includes(r.status));
    if (erros.length) { const erro = erros.map(r => `${r.sku}: ${r.erro ?? r.bloqueios?.join(' · ') ?? r.status}`).join('\n'); setFalha(erro); toast.error(erro); }
    else { toast.success('Células aplicadas.'); setPrevia(null); }
    await invalidar();
  }, onError: async e => { setFalha(formatError(e)); toast.error(formatError(e)); await invalidar(); }, onSettled: () => setProgresso(null) });
  const ocupado = executar.isPending;
  const pagina = Math.min(nav.pagina, Math.max(1, Math.ceil(produtos.length / tamanho)));
  const visiveis = produtos.slice((pagina - 1) * tamanho, pagina * tamanho);
  const prontos = new Set(previa?.resultados.filter(r => ['tem_diferenca', 'dry_run', 'sem_diferenca', 'sem_mudanca'].includes(r.status)).map(r => r.sku));
  const confirmadas = previa?.celulas.filter(c => prontos.has(c.sku) && selecao.has(chaveCelula(c))) ?? [];
  return <section className="space-y-3" aria-label={`Grade ${sistema}`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-medium">{sistema === 'bling' ? 'Bling' : 'Shopify'}</h2><span className="text-xs text-muted-foreground">{produtos.length} produtos · {recorte.length} células</span></div>
    {q.error && <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>}
    {falha && <Alert variant="destructive"><AlertDescription className="whitespace-pre-wrap">{falha}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Selecionar todos do filtro ${sistema}`} checked={checked(recorte)} disabled={!recorte.length || ocupado} onCheckedChange={v => marcar(recorte, v === true)} />Selecionar todos do filtro ({recorte.length} células)</label>
      <div className="flex flex-wrap gap-2"><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Aplicar células" contexto={{ sistema, skus: selecionadas.map(c => c.sku), campos: selecionadas.map(c => c.campo) }} size="sm" disabled={!selecionadas.length || ocupado} onClick={() => executar.mutate({ cs: selecionadas, aplicar: false })}><Check className="mr-2 h-4 w-4" />Aplicar ({selecionadas.length} células)</BotaoGuardado><Button variant="outline" size="sm" disabled={!selecao.size || ocupado} onClick={() => setSelecao(new Set())}><X className="mr-2 h-4 w-4" />Descartar seleção</Button></div>
    </div>
    {progresso && <div className="space-y-2" role="status"><p className="text-sm">{progresso.fase} · leva {Math.min(progresso.feitas + 1, progresso.total)} de {progresso.total}</p><Progress value={progresso.feitas / Math.max(1, progresso.total) * 100} /></div>}
    <div className="max-w-full overflow-hidden rounded-md border bg-card card-shadow"><Table containerClassName="max-h-[calc(100vh-9rem)] min-h-[18rem]" className="w-max min-w-[800px] border-separate border-spacing-0"><TableHeader className="sticky top-0 z-20 bg-muted"><TableRow><TableHead className="sticky left-0 z-30 w-10 min-w-10" /><TableHead className="sticky left-10 z-30 w-44 min-w-44 sm:w-64 sm:min-w-64 border-r">Produto</TableHead>{colunas.map(campo => <TableHead key={campo} className="min-w-44 border-l"><span className="flex items-center gap-2"><Checkbox aria-label={`Selecionar coluna ${rotulo(campo)} ${sistema}`} checked={checked(recorte.filter(c => c.campo === campo))} disabled={ocupado} onCheckedChange={v => marcar(recorte.filter(c => c.campo === campo), v === true)} />{rotulo(campo)}</span></TableHead>)}</TableRow></TableHeader><TableBody>
      {visiveis.map(cs => { const p = cs[0]; if (!p) return null; return <TableRow key={p.sku} className="group bg-card hover:bg-muted/50" data-foco-id={p.cod_cadastro ?? p.sku}><TableCell className="sticky left-0 z-10 bg-card align-top group-hover:bg-muted"><Checkbox aria-label={`Selecionar produto ${p.cod_cadastro ?? p.sku} ${sistema}`} checked={checked(cs)} disabled={ocupado} onCheckedChange={v => marcar(cs, v === true)} /></TableCell><TableCell className="sticky left-10 z-10 w-44 min-w-44 sm:w-64 sm:min-w-64 border-r bg-card align-top group-hover:bg-muted"><CodProduto chave={p.sku} variant="compacto" /><p className="mt-1 text-sm">{p.nome_comercial ?? '—'}</p></TableCell>{colunas.map(campo => { const c = cs.find(x => x.campo === campo); const dica = c ? instrucao(c) : null; return <TableCell key={campo} className="min-w-44 max-w-64 border-l align-top"><div className="space-y-2">{c ? <><div className="flex items-center justify-between"><Checkbox aria-label={`Selecionar célula ${p.cod_cadastro ?? p.sku} ${rotulo(campo)} ${sistema}`} checked={selecao.has(chaveCelula(c))} disabled={ocupado} onCheckedChange={v => marcar([c], v === true)} />{dica && <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`O que fazer: ${rotulo(campo)}`}><Info className="h-3.5 w-3.5 text-muted-foreground" /></Button></TooltipTrigger><TooltipContent className="max-w-sm">{dica}</TooltipContent></Tooltip>}</div><div className="flex flex-wrap items-baseline gap-1 break-words text-sm"><span className="text-warning line-through decoration-warning/50">{valor(campo, c.valor_destino)}</span><span className="text-warning">→</span><span className="font-medium">{valor(campo, c.valor_sncf)}</span></div></> : <span className="text-muted-foreground">—</span>}</div></TableCell>; })}</TableRow>; })}
      {(q.isLoading || !visiveis.length) && <TableRow><TableCell colSpan={colunas.length + 2} className="py-8 text-center text-muted-foreground">{q.error ? 'Não foi possível carregar as células.' : q.isLoading ? 'Carregando células…' : 'Nenhuma divergência neste filtro.'}</TableCell></TableRow>}
    </TableBody></Table></div>
    <RodapePaginacao total={produtos.length} pagina={pagina} tamanhoPagina={tamanho} tela={`conciliacao_grade_${sistema}`} onPagina={v => setNav({ pagina: v })} onTamanhoPagina={v => { setTamanho(v); setNav({ pagina: 1 }); }} />
    <Dialog open={!!previa} onOpenChange={v => { if (!v && !ocupado) setPrevia(null); }}><DialogContent aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto" onEscapeKeyDown={e => { if (ocupado) e.preventDefault(); }} onInteractOutside={e => { if (ocupado) e.preventDefault(); }}><DialogHeader><DialogTitle>Confirmar · {confirmadas.length} células</DialogTitle></DialogHeader>
      {falha && <Alert variant="destructive"><AlertDescription className="whitespace-pre-wrap">{falha}</AlertDescription></Alert>}
      {previa?.resultados.map(r => <div key={r.sku} className="border-b py-2 text-sm"><CodProduto chave={r.sku} variant="compacto" />{r.erro || !prontos.has(r.sku) ? <p className="text-destructive">{r.erro ?? r.bloqueios?.join(' · ') ?? r.status}</p> : (r.de_para ?? []).filter(d => previa.celulas.some(c => c.sku === r.sku && c.campo === d.campo) || (d.campo.startsWith('Marca (') && previa.celulas.some(c => c.sku === r.sku && c.campo === 'Marca'))).map(d => <p key={d.campo}>{rotulo(d.campo)}: {valor(d.campo, sistema === 'bling' ? d.bling : d.shopify)} → {valor(d.campo, sistema === 'bling' ? d.sncf : d.novo)}</p>)}{r.avisos?.map(a => <p key={a} className="text-xs text-warning">{a}</p>)}</div>)}
      {progresso && <Progress value={progresso.feitas / Math.max(1, progresso.total) * 100} />}
      <DialogFooter><Button variant="outline" disabled={ocupado} onClick={() => setPrevia(null)}>Voltar</Button><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Confirmar células" disabled={ocupado || !confirmadas.length} onClick={() => executar.mutate({ cs: confirmadas, aplicar: true })}>Confirmar aplicação</BotaoGuardado></DialogFooter>
    </DialogContent></Dialog>
  </section>;
}

function progressosoTotal(total: number) { return Math.max(1, total); }