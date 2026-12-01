// Mercado Livre — processo único pela planilha (29/11/2026, decisão Flavio 11h10).
// Fluxo "1 Ler planilha do ML · 2 Marcar o que muda · 3 Gerar e subir no ML". Nenhuma escrita pelo Bling:
// o SNCF devolve a mesma planilha baixada do ML com só as células marcadas alteradas (edge ml-planilha-gerar).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Pencil, Wand2, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatBRL } from '@/lib/format-currency';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { LerPlanilhaMl } from '@/components/acervo/LerPlanilhaMl';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { contarPorCampo, motivoBloqueioGerar, planilhaAntiga, resumoGeracao, type CelulaMarcada } from '@/lib/marketplace/mlPlanilhaGeracao';

async function corpoErro(error: unknown) {
  const ctx = (error as any)?.context;
  const corpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
  return corpo?.erro ? (typeof corpo.erro === 'string' ? corpo.erro : JSON.stringify(corpo.erro)) : formatError(error);
}

export interface EstadoPlanilha { leitura: { id: string; lido_em: string; arquivo_path: string | null } | null; geracao: { leitura_id: string | null; gerado_em: string; alteracoes: { status?: string }[]; conferida_em: string | null } | null; jaUsada: boolean }
export function useEstadoPlanilhaMl() {
  return useQuery({
    queryKey: ['ml-planilha', 'estado'],
    queryFn: async (): Promise<EstadoPlanilha> => {
      const [l, g] = await Promise.all([
        supabase.from('ml_planilha_leitura').select('id,lido_em,arquivo_path').eq('tipo', 'anuncios').order('lido_em', { ascending: false }).limit(1).maybeSingle(),
        (supabase as any).from('ml_planilha_geracao').select('leitura_id,gerado_em,alteracoes,conferida_em').order('gerado_em', { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (l.error) throw l.error;
      if (g.error) throw g.error;
      const leitura = l.data as EstadoPlanilha['leitura'];
      // O ML aceita cada planilha baixada uma única vez: leitura com geração registrada não gera de novo.
      let jaUsada = false;
      if (leitura) {
        const u = await (supabase as any).from('ml_planilha_geracao').select('id').eq('leitura_id', leitura.id).limit(1);
        if (u.error) throw u.error;
        jaUsada = (u.data ?? []).length > 0;
      }
      return { leitura, geracao: g.data, jaUsada };
    },
  });
}

const Passo = ({ n, children, ativo }: { n: number; children: React.ReactNode; ativo?: boolean }) =>
  <span className={cn('inline-flex items-center gap-1.5', !ativo && 'text-muted-foreground')}>
    <span className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-medium', ativo && 'border-primary text-primary')}>{n}</span>{children}
  </span>;

export function FluxoPlanilhaMl({ marcadas, podeGerar, onGerado, onLimpar, foraDaPlanilha = 0 }: { marcadas: CelulaMarcada[]; podeGerar: boolean; onGerado: () => void; onLimpar: () => void; foraDaPlanilha?: number }) {
  const qc = useQueryClient();
  const estado = useEstadoPlanilhaMl();
  const [aberto, setAberto] = useState(false);
  const [feito, setFeito] = useState<{ celulas: number } | null>(null);
  const leitura = estado.data?.leitura ?? null;
  const antiga = planilhaAntiga(leitura?.lido_em);
  const semArquivo = !!leitura && !leitura.arquivo_path;
  const g = estado.data?.geracao;
  const res = resumoGeracao(g?.alteracoes);
  const porCampo = contarPorCampo(marcadas);
  const gerar = useMutation({
    mutationFn: async () => {
      if (!leitura) throw new Error('Nenhuma planilha de Anúncios lida.');
      const { data, error } = await supabase.functions.invoke('ml-planilha-gerar', { body: { leitura_id: leitura.id, alteracoes: marcadas.map(c => ({ mlb: c.mlb, campo: c.campo, valor: c.valor })) } });
      if (error) throw new Error(await corpoErro(error));
      if (!data?.ok) throw new Error(data?.erro ?? 'Geração falhou sem mensagem.');
      const bin = atob(data.arquivo_base64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = data.arquivo_nome; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return data;
    },
    onSuccess: async d => { setFeito({ celulas: d.celulas }); onGerado(); await qc.invalidateQueries({ queryKey: ['ml-planilha'] }); },
    onError: e => toast.error(formatError(e)),
  });
  const jaUsada = !!estado.data?.jaUsada;
  const bloqueio = motivoBloqueioGerar({ temLeitura: !!leitura, jaUsada, antiga, semArquivo, marcadas: 1 });
  const motivoBotao = motivoBloqueioGerar({ temLeitura: !!leitura, jaUsada, antiga, semArquivo, marcadas: marcadas.length, foraDaPlanilha });

  return <div className="space-y-2 rounded-md border p-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <Passo n={1} ativo>Ler planilha do ML</Passo><span className="text-muted-foreground">·</span>
      <Passo n={2} ativo={!bloqueio}>Marcar o que muda</Passo><span className="text-muted-foreground">·</span>
      <Passo n={3} ativo={!bloqueio && marcadas.length > 0}>Gerar e subir no ML</Passo>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {podeGerar && <LerPlanilhaMl />}
        {podeGerar && <TooltipProvider delayDuration={150}><Tooltip><TooltipTrigger asChild><span tabIndex={motivoBotao ? 0 : -1} aria-label={motivoBotao ?? undefined}>
          <Button size="sm" disabled={!!motivoBotao} onClick={() => { setFeito(null); setAberto(true); }}>
            <Download className="h-4 w-4" />Gerar planilha para o Mercado Livre ({marcadas.length} {marcadas.length === 1 ? 'célula' : 'células'})
          </Button></span></TooltipTrigger>{motivoBotao && <TooltipContent>{motivoBotao}</TooltipContent>}</Tooltip></TooltipProvider>}
        {podeGerar && <PadronizarCondicoesMl leituraId={leitura?.id ?? null} lidoEm={leitura?.lido_em ?? null} bloqueio={bloqueio} />}
        {marcadas.length > 0 && <Button size="sm" variant="ghost" onClick={onLimpar}>Descartar seleção</Button>}
      </div>
    </div>
    <div className="text-xs text-muted-foreground">
      Última leitura de Anúncios: {leitura ? fmtDataHora(leitura.lido_em) : 'nunca'}
      {' · '}Última geração: {g ? `${fmtDataHora(g.gerado_em)} — ${res.pedidas} pedidas · ${res.confirmadas} confirmadas · ${res.nao_confirmadas} não confirmadas${g.conferida_em ? '' : ' (aguardando a próxima leitura)'}` : 'nenhuma'}
    </div>
    {leitura && jaUsada && <Alert><AlertDescription>Esta planilha já foi usada — baixe uma nova no ML e leia de novo.</AlertDescription></Alert>}
    {leitura && antiga && <Alert variant="destructive"><AlertDescription>Planilha antiga — baixe de novo no Mercado Livre antes de gerar.</AlertDescription></Alert>}
    {semArquivo && !antiga && <Alert><AlertDescription>Esta leitura é anterior à guarda do arquivo original — leia a planilha de novo para poder gerar.</AlertDescription></Alert>}
    <Dialog open={aberto} onOpenChange={o => !gerar.isPending && setAberto(o)}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
        <DialogHeader><DialogTitle>Gerar planilha para o Mercado Livre</DialogTitle></DialogHeader>
        {feito ? <div className="space-y-2 text-sm">
          <p className="font-medium">{feito.celulas} {feito.celulas === 1 ? 'célula alterada' : 'células alteradas'} · arquivo baixado.</p>
          <p>Suba este arquivo no Mercado Livre em Anúncios › Edição em massa. Na próxima leitura o SNCF confere.</p>
        </div> : <>
          <div className="space-y-1 text-sm">
            <div className="font-medium">{marcadas.length} {marcadas.length === 1 ? 'célula' : 'células'} em {new Set(marcadas.map(c => c.mlb)).size} anúncios · Preço {porCampo.PRICE} · Estado {porCampo.STATUS}</div>
            <div className="text-muted-foreground">Vai alterar só as células marcadas na planilha lida em {leitura ? fmtDataHora(leitura.lido_em) : '—'}. Nada mais muda.</div>
          </div>
          <ScrollArea className="max-h-[50vh] min-h-0 flex-1 rounded-md border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted"><tr className="text-left"><th className="px-2 py-1">MLB</th><th className="px-2 py-1">Anúncio</th><th className="px-2 py-1">Campo</th><th className="px-2 py-1">De → Para</th></tr></thead>
              <tbody>{marcadas.map((c, i) => <tr key={`${c.mlb}|${c.campo}`} className={cn(i % 2 && 'bg-muted/40')}>
                <td className="px-2 py-1 font-mono">{c.mlb}</td><td className="max-w-[280px] truncate px-2 py-1" title={c.titulo ?? ''}>{c.titulo}</td>
                <td className="px-2 py-1">{c.campo === 'PRICE' ? 'Preço' : 'Estado'}</td>
                <td className="whitespace-nowrap px-2 py-1 tabular-nums">{c.campo === 'PRICE' ? `${c.de != null ? formatBRL(Number(c.de)) : '—'} → ${formatBRL(Number(c.valor))}` : `${c.de ?? '—'} → ${c.valor}`}</td>
              </tr>)}</tbody>
            </table>
          </ScrollArea>
        </>}
        <DialogFooter>
          {feito ? <Button onClick={() => setAberto(false)}>Fechar</Button> : <>
            <Button variant="outline" disabled={gerar.isPending} onClick={() => setAberto(false)}>Cancelar</Button>
            <Button disabled={gerar.isPending || !!motivoBotao} onClick={() => gerar.mutate()}>{gerar.isPending ? 'Gerando…' : `Gerar planilha (${marcadas.length} ${marcadas.length === 1 ? 'célula' : 'células'})`}</Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

/** Preço ML do SNCF (produto_loja.preco da loja ml), editável pela RPC fn_produto_loja_definir_preco. */
function baixarXlsx(base64: string, nome: string) {
  const bin = atob(base64); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
interface Simulacao { contagem: { anuncios: number; descricao: number; descricao_igual: number; sem_catalogo: number; sem_produto: number; retirada: number; retirada_igual: number }; exemplos: { mlb: string; sku: string; antes: string | null; depois: string; original: string }[] }

/** Condições gerais: descrição pelo catálogo (limpa para o ML) e retirada "Não aceito", calculadas no servidor. */
function PadronizarCondicoesMl({ leituraId, lidoEm, bloqueio }: { leituraId: string | null; lidoEm: string | null; bloqueio: string | null }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [op, setOp] = useState({ descricao: true, retirada: true });
  const [feito, setFeito] = useState<{ celulas: number } | null>(null);
  const chamar = async (simular: boolean) => {
    const { data, error } = await supabase.functions.invoke('ml-planilha-gerar', { body: { leitura_id: leituraId, padronizar: op, simular } });
    if (error) throw new Error(await corpoErro(error));
    if (!data?.ok) throw new Error(data?.erro ?? 'Falhou sem mensagem.');
    return data;
  };
  const sim = useQuery({ queryKey: ['ml-planilha', 'padronizar', leituraId, op], enabled: aberto && !!leituraId && (op.descricao || op.retirada) && !feito,
    queryFn: async () => (await chamar(true)) as { simulacao: Simulacao; celulas: number; anuncios: number }, staleTime: 0 });
  const gerar = useMutation({
    mutationFn: async () => { const d = await chamar(false); baixarXlsx(d.arquivo_base64, d.arquivo_nome); return d; },
    onSuccess: async d => { setFeito({ celulas: d.celulas }); await qc.invalidateQueries({ queryKey: ['ml-planilha'] }); },
    onError: e => toast.error(formatError(e)),
  });
  const c = sim.data?.simulacao?.contagem;
  return <>
    <TooltipProvider delayDuration={150}><Tooltip><TooltipTrigger asChild><span tabIndex={bloqueio ? 0 : -1}>
      <Button size="sm" variant="outline" disabled={!!bloqueio} onClick={() => { setFeito(null); setAberto(true); }}><Wand2 className="h-4 w-4" />Descrição e retirada</Button>
    </span></TooltipTrigger>{bloqueio && <TooltipContent>{bloqueio}</TooltipContent>}</Tooltip></TooltipProvider>
    <Dialog open={aberto} onOpenChange={o => !gerar.isPending && setAberto(o)}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
        <DialogHeader><DialogTitle>Descrição pelo catálogo e retirada pessoal</DialogTitle></DialogHeader>
        {feito ? <div className="space-y-2 text-sm">
          <p className="font-medium">{feito.celulas} {feito.celulas === 1 ? 'célula alterada' : 'células alteradas'} · arquivo baixado.</p>
          <p>Suba este arquivo no Mercado Livre em Anúncios › Edição em massa. Na próxima leitura o SNCF confere.</p>
        </div> : <div className="min-h-0 flex-1 space-y-3 overflow-y-auto text-sm">
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><Checkbox checked={op.descricao} onCheckedChange={v => setOp(o => ({ ...o, descricao: !!v }))} />Descrição do catálogo (sem emoji, setas viram “:”)</label>
            <label className="flex items-center gap-2"><Checkbox checked={op.retirada} onCheckedChange={v => setOp(o => ({ ...o, retirada: !!v }))} />Retirar pessoalmente: Não aceito</label>
          </div>
          <p className="text-muted-foreground">Planilha lida em {lidoEm ? fmtDataHora(lidoEm) : '—'}. Só os anúncios que mudam entram no arquivo; produtos sem descrição no catálogo mantêm a descrição atual do ML.</p>
          {sim.isLoading && <p className="text-muted-foreground">Calculando…</p>}
          {sim.error && <Alert variant="destructive"><AlertDescription>{formatError(sim.error)}</AlertDescription></Alert>}
          {c && <div className="rounded-md border bg-card p-3 space-y-1">
            <div className="font-medium">{sim.data!.anuncios} {sim.data!.anuncios === 1 ? 'anúncio' : 'anúncios'} · {sim.data!.celulas} células</div>
            {op.descricao && <div>Descrição: {c.descricao} trocam · {c.descricao_igual} já iguais · {c.sem_catalogo} sem descrição no catálogo · {c.sem_produto} sem produto ligado</div>}
            {op.retirada && <div>Retirada: {c.retirada} passam a “Não aceito” · {c.retirada_igual} já estavam</div>}
          </div>}
          {sim.data?.simulacao?.exemplos?.map(e => <div key={e.mlb} className="rounded-md border bg-card p-3 space-y-1">
            <div className="text-xs text-muted-foreground font-mono">{e.mlb} · {e.sku}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><div className="text-xs font-medium">Catálogo</div><pre className="whitespace-pre-wrap break-words text-xs">{e.original}</pre></div>
              <div><div className="text-xs font-medium">Vai para o ML</div><pre className="whitespace-pre-wrap break-words text-xs">{e.depois}</pre></div>
            </div>
          </div>)}
        </div>}
        <DialogFooter>
          {feito ? <Button onClick={() => setAberto(false)}>Fechar</Button> : <>
            <Button variant="outline" disabled={gerar.isPending} onClick={() => setAberto(false)}>Cancelar</Button>
            <Button disabled={gerar.isPending || !sim.data?.celulas} onClick={() => gerar.mutate()}>{gerar.isPending ? 'Gerando…' : `Gerar planilha (${sim.data?.celulas ?? 0} células)`}</Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export function PrecoMlEditavel({ sku, valor, podeEditar }: { sku: string; valor: number | null; podeEditar: boolean }) {
  const qc = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [txt, setTxt] = useState('');
  const salvar = useMutation({
    mutationFn: async () => {
      const n = Number(txt.replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0) throw new Error('Informe um preço maior que zero.');
      const { error } = await (supabase as any).rpc('fn_produto_loja_definir_preco', { p_sku: sku, p_loja_slug: 'ml', p_preco: n });
      if (error) throw error;
    },
    onSuccess: async () => { setEditando(false); toast.success('Preço ML atualizado.'); await qc.invalidateQueries({ queryKey: ['ml-anuncios'] }); },
    onError: e => toast.error(formatError(e)),
  });
  if (!editando) return <span className="inline-flex items-center gap-1 tabular-nums">
    {valor != null ? formatBRL(Number(valor)) : <span className="text-muted-foreground">sem preço ML</span>}
    {podeEditar && <Button variant="ghost" size="sm" className="h-5 w-5 p-0" aria-label={`Editar preço ML de ${sku}`} onClick={() => { setTxt(valor != null ? String(valor).replace('.', ',') : ''); setEditando(true); }}><Pencil className="h-3 w-3" /></Button>}
  </span>;
  return <span className="inline-flex items-center gap-1">
    <Input autoFocus aria-label={`Preço ML de ${sku}`} className="h-6 w-20 px-1 text-right text-xs" value={txt} onChange={e => setTxt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') salvar.mutate(); if (e.key === 'Escape') setEditando(false); }} />
    <Button variant="ghost" size="sm" className="h-5 w-5 p-0" aria-label="Salvar" disabled={salvar.isPending} onClick={() => salvar.mutate()}><Check className="h-3 w-3" /></Button>
    <Button variant="ghost" size="sm" className="h-5 w-5 p-0" aria-label="Cancelar" onClick={() => setEditando(false)}><X className="h-3 w-3" /></Button>
  </span>;
}
