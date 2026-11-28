import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ScanSearch, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { BotaoGuardado } from '@/components/acesso/BotaoGuardado';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';

// ML só possui espelho de leitura; não inventar uma ação de correção externa.
export function ControleDivergenciasMl({ divergencias }: { divergencias: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ml-anuncios', 'ultima-execucao'], queryFn: async () => {
    const r = await supabase.from('bling_anuncio_sync_execucao').select('*').order('iniciado_em', { ascending: false }).limit(1).maybeSingle();
    if (r.error) throw r.error;
    return r.data;
  } });
  const ler = useMutation({ mutationFn: async () => {
    const r = await supabase.functions.invoke('bling-anuncios-sync', { body: {} });
    if (r.error) {
      const ctx = r.error.context instanceof Response ? r.error.context : null;
      const corpo = ctx ? await ctx.clone().json().catch(() => null) : null;
      throw new Error(corpo?.erro ?? r.error.message);
    }
    if (!r.data?.ok) throw new Error(r.data?.erro ?? 'Leitura falhou sem mensagem.');
  }, onSuccess: async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ['ml-anuncios'] }), qc.invalidateQueries({ queryKey: ['conciliacao-fila'] })]);
    toast.success('Leitura dos anúncios concluída.');
  }, onError: e => toast.error(formatError(e)) });
  const l = q.data;
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
    {q.error ? <p role="alert" className="text-destructive">{formatError(q.error)}</p> : <>
      <span><span className="text-xs text-muted-foreground">Iniciada </span>{l ? fmtDataHora(l.iniciado_em) : '—'}</span>
      <span><span className="text-xs text-muted-foreground">Concluída </span>{l?.terminado_em ? fmtDataHora(l.terminado_em) : '—'}</span>
      <span><span className="text-xs text-muted-foreground">Lidos </span>{l?.total_lidos ?? 0}</span>
      <span><span className="text-xs text-muted-foreground">Divergências </span>{divergencias}</span>
      {l?.erro && <p role="alert" className="text-destructive">{l.erro}</p>}
    </>}
    <div className="ml-auto flex gap-2">
      <BotaoGuardado slug="acao.marketplace.sincronizar" rotuloAcao="Ler agora" size="sm" variant="outline" disabled={ler.isPending} onClick={() => ler.mutate()}>{ler.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}Detectar</BotaoGuardado>
      <Tooltip><TooltipTrigger asChild><span tabIndex={0}><Button size="sm" variant="outline" disabled><Wrench className="h-4 w-4" />Corrigir</Button></span></TooltipTrigger><TooltipContent>O Mercado Livre ainda não possui correção automática de anúncios.</TooltipContent></Tooltip>
    </div>
  </div>;
}