// Divergências por célula (28/11/2026): reaproveita a grade sticky/checkbox da revisão diária.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Info, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { BotaoGuardado } from '@/components/acesso/BotaoGuardado';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { RodapePaginacao, DEFAULT_PAGE_SIZE } from '@/components/tabela/RodapePaginacao';
import { CodProduto } from '@/components/produto/CodProduto';
import { useEstadoTela } from '@/lib/navegacao';
import { formatError } from '@/lib/format-error';
import { fmtDataHora } from '@/lib/data';
import { mostrarCampoBling, rotulosCamposBling } from '@/lib/acervo/rotulosCamposBling';
import { chaveCelula, lotesCelulas, type CelulaDivergencia, type SistemaGrade } from '@/lib/acervo/divergenciasGrade';

type Resultado = { sku: string; status: string; erro?: string; bloqueios?: string[]; avisos?: string[]; de_para?: { campo: string; bling?: unknown; sncf?: unknown; shopify?: unknown; novo?: unknown }[] };
type Previa = { celulas: CelulaDivergencia[]; resultados: Resultado[] };
type Progresso = { fase: string; feitas: number; total: number; celulas: number; totalCelulas: number; emAndamento: boolean };
type Envio = { celulas: CelulaDivergencia[]; aplicadas: number; semMudanca: number; falhas: string[] };
const sucesso = (r: Resultado) => ['ok', 'sem_diferenca', 'corrigido', 'sem_mudanca'].includes(r.status);
const mensagemResultado = (r: Resultado) => `${r.sku}: ${r.erro ?? r.bloqueios?.join(' · ') ?? r.status}`;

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

/** Fonte única das células (grade e card da Conciliação usam a mesma). */
export async function buscarCelulasDivergencia(sistema: SistemaGrade): Promise<CelulaDivergencia[]> {
    const out: CelulaDivergencia[] = [];
    for (let de = 0; ; de += 1000) {
      const r = await supabase.rpc('fn_conciliacao_divergencia_celulas', { p_sistema: sistema }).order('sku').order('campo').range(de, de + 999);
      if (r.error) throw r.error;
      if (!Array.isArray(r.data)) throw new Error('A consulta de células não devolveu uma lista.');
      out.push(...r.data);
      if (r.data.length < 1000) break;
    }
    return out;
}

export function DivergenciasGrade({ sistema, filtrar, instrucao, temFiltros = false }: {
  sistema: SistemaGrade; filtrar: (c: CelulaDivergencia) => boolean; instrucao: (c: CelulaDivergencia) => string | null;
  temFiltros?: boolean;
}) {
  const qc = useQueryClient();
  const [nav, setNav] = useEstadoTela({ pagina: 1 }, { prefixo: `grade-${sistema}` });
  const [tamanho, setTamanho] = useState<number>(DEFAULT_PAGE_SIZE);
  const [selecao, setSelecao] = useState<Set<string>>(new Set());
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const comparacao = useQuery({ queryKey: ['bling-sync', 'execucoes'], enabled: sistema === 'bling', queryFn: async () => {
    const r = await supabase.from('bling_produto_sync_execucao').select('*').order('criado_em', { ascending: false }).limit(1);
    if (r.error) throw r.error;
    return r.data;
  } });
  const q = useQuery({ queryKey: ['conciliacao-divergencia-celulas', sistema], queryFn: () => buscarCelulasDivergencia(sistema) });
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
    setEnvio(aplicar ? { celulas: cs, aplicadas: 0, semMudanca: 0, falhas: [] } : null);
    const lotes = lotesCelulas(cs, sistema), resultados: Resultado[] = [];
    let concluidas = 0, aplicadas = 0, semMudanca = 0;
    const erros: string[] = [];
    for (let i = 0; i < lotes.length; i++) {
      const lote = lotes[i];
      const celulasLote = cs.filter(c => lote.skus.includes(c.sku) && lote.campos.includes(c.campo));
      const base = { fase: aplicar ? 'Enviando' : 'Comparando', total: lotes.length, totalCelulas: cs.length };
      setProgresso({ ...base, feitas: i, celulas: concluidas, emAndamento: true });
      const rs = await chamar(sistema, lote, aplicar); resultados.push(...rs);
      concluidas += celulasLote.length;
      if (aplicar) {
        const oks = new Set(rs.filter(sucesso).map(r => r.sku));
        const semMud = new Set(rs.filter(r => r.status === 'sem_mudanca').map(r => r.sku));
        const confirmadasLote = celulasLote.filter(c => oks.has(c.sku));
        // sem_mudanca numa célula que a grade mostrava divergente não é sucesso: o destino já tinha o valor que a edge enviaria.
        const nSem = confirmadasLote.filter(c => semMud.has(c.sku)).length;
        semMudanca += nSem; aplicadas += confirmadasLote.length - nSem;
        erros.push(...rs.filter(r => !sucesso(r)).map(mensagemResultado));
        marcar(confirmadasLote, false);
        setEnvio({ celulas: cs, aplicadas, semMudanca, falhas: [...erros] });
      }
      setProgresso({ ...base, feitas: i + 1, celulas: concluidas, emAndamento: false });
    }
    return resultados;
  }, onSuccess: async (rs, { cs, aplicar }) => {
    if (!aplicar) { setPrevia({ celulas: cs, resultados: rs }); return; }
    const erros = rs.filter(r => !sucesso(r));
    if (erros.length) { const erro = erros.map(mensagemResultado).join('\n'); setFalha(erro); toast.error(erro); }
    else if (rs.some(r => r.status === 'sem_mudanca')) toast.warning(`Algumas células ficaram sem mudança no ${nomeSistema}.`);
    else toast.success('Células aplicadas.');
    await invalidar();
  }, onError: async (e, { aplicar }) => {
    const erro = formatError(e);
    setFalha(erro); toast.error(erro);
    if (aplicar) setEnvio(old => old ? { ...old, falhas: [...old.falhas, erro] } : old);
    await invalidar();
  }, onSettled: () => setProgresso(null) });
  const ocupado = executar.isPending;
  const pagina = Math.min(nav.pagina, Math.max(1, Math.ceil(produtos.length / tamanho)));
  const visiveis = produtos.slice((pagina - 1) * tamanho, pagina * tamanho);
  const prontos = new Set(previa?.resultados.filter(r => ['tem_diferenca', 'dry_run', 'sem_diferenca', 'sem_mudanca'].includes(r.status)).map(r => r.sku));
  const confirmadas = previa?.celulas.filter(c => prontos.has(c.sku) && selecao.has(chaveCelula(c))) ?? [];
  const nomeSistema = sistema === 'bling' ? 'Bling' : 'Shopify';
  const resumoCelulas = envio?.celulas ?? confirmadas;
  const porCampo = new Map<string, number>();
  for (const c of resumoCelulas) porCampo.set(rotulo(c.campo), (porCampo.get(rotulo(c.campo)) ?? 0) + 1);
  const resumo = `${resumoCelulas.length} células em ${new Set(resumoCelulas.map(c => c.sku)).size} produtos · ${[...porCampo].map(([campo, n]) => `${campo} ${n}`).join(' · ')}`;
  const fechar = () => { setPrevia(null); setEnvio(null); };
  const falhasPrevia = previa?.resultados.filter(r => !prontos.has(r.sku)).map(mensagemResultado) ?? [];
  return <section className="space-y-3" aria-label={`Grade ${sistema}`}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-medium">{sistema === 'bling' ? 'Bling' : 'Shopify'}</h2><span className="text-xs text-muted-foreground">{produtos.length} produtos · {recorte.length} células</span></div>
    {q.error && <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>}
    {comparacao.error && <Alert variant="destructive"><AlertDescription>{formatError(comparacao.error)}</AlertDescription></Alert>}
    {falha && <Alert variant="destructive"><AlertDescription className="whitespace-pre-wrap">{falha}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Selecionar todos do filtro ${sistema}`} checked={checked(recorte)} disabled={!recorte.length || ocupado} onCheckedChange={v => marcar(recorte, v === true)} />Selecionar todos do filtro ({recorte.length} células)</label>
      <div className="flex flex-wrap gap-2"><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Aplicar células" contexto={{ sistema, skus: selecionadas.map(c => c.sku), campos: selecionadas.map(c => c.campo) }} size="sm" disabled={!selecionadas.length || ocupado} onClick={() => executar.mutate({ cs: selecionadas, aplicar: false })}><Check className="mr-2 h-4 w-4" />Aplicar ({selecionadas.length} células)</BotaoGuardado><Button variant="outline" size="sm" disabled={!selecao.size || ocupado} onClick={() => setSelecao(new Set())}><X className="mr-2 h-4 w-4" />Descartar seleção</Button></div>
    </div>
    {progresso && !envio && <div className="space-y-2" role="status"><p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Comparando · leva {Math.min(progresso.feitas + 1, progresso.total)} de {progresso.total} · {progresso.celulas}/{progresso.totalCelulas} células</p><Progress value={progresso.celulas / Math.max(1, progresso.totalCelulas) * 100} /></div>}
    <div className="max-w-full overflow-hidden rounded-md border bg-card card-shadow"><Table containerClassName="max-h-[calc(100vh-9rem)] min-h-[18rem]" className="w-max min-w-[800px] border-separate border-spacing-0"><TableHeader className="sticky top-0 z-20 bg-muted"><TableRow><TableHead className="sticky left-0 z-30 w-10 min-w-10" /><TableHead className="sticky left-10 z-30 w-44 min-w-44 sm:w-64 sm:min-w-64 border-r">Produto</TableHead>{colunas.map(campo => <TableHead key={campo} className="min-w-44 border-l"><span className="flex items-center gap-2"><Checkbox aria-label={`Selecionar coluna ${rotulo(campo)} ${sistema}`} checked={checked(recorte.filter(c => c.campo === campo))} disabled={ocupado} onCheckedChange={v => marcar(recorte.filter(c => c.campo === campo), v === true)} />{rotulo(campo)}</span></TableHead>)}</TableRow></TableHeader><TableBody>
      {visiveis.map(cs => { const p = cs[0]; if (!p) return null; return <TableRow key={p.sku} className="group bg-card hover:bg-muted/50" data-foco-id={p.cod_cadastro ?? p.sku}><TableCell className="sticky left-0 z-10 bg-card align-top group-hover:bg-muted"><Checkbox aria-label={`Selecionar produto ${p.cod_cadastro ?? p.sku} ${sistema}`} checked={checked(cs)} disabled={ocupado} onCheckedChange={v => marcar(cs, v === true)} /></TableCell><TableCell className="sticky left-10 z-10 w-44 min-w-44 sm:w-64 sm:min-w-64 border-r bg-card align-top group-hover:bg-muted"><CodProduto chave={p.sku} variant="completo" /><p className="mt-1 text-sm">{p.nome_comercial ?? '—'}</p></TableCell>{colunas.map(campo => { const c = cs.find(x => x.campo === campo); const dica = c ? instrucao(c) : null; return <TableCell key={campo} className="min-w-44 max-w-64 border-l align-top"><div className="space-y-2">{c ? <><div className="flex items-center justify-between"><Checkbox aria-label={`Selecionar célula ${p.cod_cadastro ?? p.sku} ${rotulo(campo)} ${sistema}`} checked={selecao.has(chaveCelula(c))} disabled={ocupado} onCheckedChange={v => marcar([c], v === true)} />{dica && <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`O que fazer: ${rotulo(campo)}`}><Info className="h-3.5 w-3.5 text-muted-foreground" /></Button></TooltipTrigger><TooltipContent className="max-w-sm">{dica}</TooltipContent></Tooltip>}</div><div className="flex flex-wrap items-baseline gap-1 break-words text-sm"><span className="text-warning line-through decoration-warning/50">{valor(campo, c.valor_destino)}</span><span className="text-warning">→</span><span className="font-medium">{valor(campo, c.valor_sncf)}</span></div></> : <span className="text-muted-foreground">—</span>}</div></TableCell>; })}</TableRow>; })}
      {(q.isLoading || !visiveis.length) && <TableRow><TableCell colSpan={colunas.length + 2} className="py-8 text-center text-muted-foreground">{q.error ? 'Não foi possível carregar as células.' : q.isLoading ? 'Carregando células…' : temFiltros ? 'Nenhuma divergência neste filtro.' : <>Nenhuma divergência no {nomeSistema}.{sistema === 'bling' && <> Última comparação {comparacao.isLoading ? '…' : comparacao.data?.[0]?.criado_em ? fmtDataHora(comparacao.data[0].criado_em) : 'não registrada'}.</>}</>}</TableCell></TableRow>}
    </TableBody></Table></div>
    <RodapePaginacao total={produtos.length} pagina={pagina} tamanhoPagina={tamanho} tela={`conciliacao_grade_${sistema}`} onPagina={v => setNav({ pagina: v })} onTamanhoPagina={v => { setTamanho(v); setNav({ pagina: 1 }); }} />
    <Dialog open={!!previa} onOpenChange={v => { if (!v && !ocupado) fechar(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-3xl" onEscapeKeyDown={e => { if (ocupado) e.preventDefault(); }} onInteractOutside={e => { if (ocupado) e.preventDefault(); }}>
        <DialogHeader className="shrink-0 pr-5 text-left">
          <DialogTitle>{envio ? ocupado ? `Enviando ao ${nomeSistema}` : 'Envio concluído' : 'Confirmar aplicação'}</DialogTitle>
          <p className="text-sm font-medium">{resumo}</p>
          <DialogDescription className="text-xs">Vai gravar no {nomeSistema} só os campos marcados. Nada mais muda.</DialogDescription>
        </DialogHeader>
        {envio ? <div className="min-h-0 space-y-3 overflow-hidden">
          {progresso ? <div className="space-y-3 py-4" role="status" aria-live="polite">
            <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />Enviando ao {nomeSistema}… leva {Math.min(progresso.feitas + (progresso.emAndamento ? 1 : 0), progresso.total)} de {progresso.total}{progresso.emAndamento ? ' em andamento' : ' concluída'} · {progresso.celulas}/{progresso.totalCelulas} células</p>
            <Progress aria-label="Células processadas" aria-valuenow={progresso.celulas / Math.max(1, progresso.totalCelulas) * 100} value={progresso.celulas / Math.max(1, progresso.totalCelulas) * 100} />
          </div> : <p className="text-sm font-medium" role="status">{envio.aplicadas} aplicadas · {envio.celulas.length - envio.aplicadas - envio.semMudanca} falhas</p>}
          {!ocupado && envio.semMudanca > 0 && <p className="text-sm text-warning" role="status">{envio.semMudanca} células sem mudança no {nomeSistema} (valor de destino já era o que a edge enviaria)</p>}
          {!!envio.falhas.length && <ScrollArea className="h-[30vh] max-h-[50vh] rounded-md border"><ul className="space-y-2 p-3 text-xs text-destructive">{envio.falhas.map((erro, i) => <li key={i} className="whitespace-pre-wrap break-words">{erro}</li>)}</ul></ScrollArea>}
        </div> : <ScrollArea className="h-[50vh] max-h-[50vh] min-h-0 rounded-md border">
          <Table className="table-fixed text-xs" containerClassName="overflow-visible">
            <TableHeader className="sticky top-0 z-10"><TableRow>
              <TableHead className="h-8 w-[18%] px-2">Cód.</TableHead><TableHead className="h-8 w-[27%] px-2">Produto</TableHead><TableHead className="h-8 w-[23%] px-2">Campo</TableHead><TableHead className="h-8 w-[32%] px-2">De → Para</TableHead>
            </TableRow></TableHeader>
            <TableBody>{confirmadas.map(c => {
              const r = previa?.resultados.find(r => r.sku === c.sku);
              const d = r?.de_para?.find(d => d.campo === c.campo);
              const de = d ? sistema === 'bling' ? d.bling : d.shopify : c.valor_destino;
              const para = d ? sistema === 'bling' ? d.sncf : d.novo : c.valor_sncf;
              return <TableRow key={chaveCelula(c)} className="odd:bg-muted/30">
                <TableCell className="break-words px-2 py-1.5"><CodProduto chave={c.sku} variant="completo" /></TableCell>
                <TableCell className="px-2 py-1.5"><span className="block truncate" title={c.nome_comercial ?? ''}>{c.nome_comercial ?? '—'}</span></TableCell>
                <TableCell className="break-words px-2 py-1.5">{rotulo(c.campo)}</TableCell>
                <TableCell className="break-words px-2 py-1.5">{valor(c.campo, de)} → {valor(c.campo, para)}{r?.avisos?.map(a => <p key={a} className="text-warning">{a}</p>)}</TableCell>
              </TableRow>;
            })}</TableBody>
          </Table>
          {!!falhasPrevia.length && <ul className="space-y-1 border-t p-3 text-xs text-destructive">{falhasPrevia.map((erro, i) => <li key={i} className="break-words">{erro}</li>)}</ul>}
        </ScrollArea>}
        <DialogFooter className="shrink-0 gap-2 border-t pt-3 sm:gap-0">
          {envio ? <Button variant="outline" disabled={ocupado} onClick={fechar}>Fechar</Button> : <><Button variant="outline" disabled={ocupado} onClick={fechar}>Cancelar</Button><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Confirmar células" disabled={ocupado || !confirmadas.length} onClick={() => executar.mutate({ cs: confirmadas, aplicar: true })}>Aplicar {confirmadas.length} células</BotaoGuardado></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

function progressosoTotal(total: number) { return Math.max(1, total); }