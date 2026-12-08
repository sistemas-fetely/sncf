import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

type Projecao = Database['public']['Views']['vw_xpm_projecao_vs_real']['Row'];
const brl = (n: number | null) => n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const sinal = (n: number) => n > 0 ? '+' : n < 0 ? '−' : '';
export const desvioBRL = (n: number | null) => n == null ? '—' : `${sinal(n)}${brl(Math.abs(n))}`;
export const desvioPct = (n: number | null) => n == null ? '—' : `${sinal(n)}${Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
export function useProjecaoVsReal(competencia?: string) {
  return useQuery({
    queryKey: ['xpm-fatura', 'projecao-vs-real', competencia], enabled: !!competencia,
    queryFn: async () => {
      const { data, error } = await supabase.from('vw_xpm_projecao_vs_real').select('*').eq('competencia', competencia!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}
export function ResumoProjecao({ foto }: { foto?: Projecao | null }) {
  if (!foto) return null;
  return <><span className="text-xs">Projetado {brl(foto.proj_total)} · Real {brl(foto.real_total)} · <span className={cn(Number(foto.dif_total) > 0 && 'text-warning')}>desvio {desvioBRL(foto.dif_total)} ({desvioPct(foto.dif_total_pct)})</span></span>{foto.foto_origem === 'reconstruida' && <Badge variant="outline" className="text-[10px]">projeção reconstruída</Badge>}</>;
}
export function ProjecaoNatureza({ foto, natureza }: { foto?: Projecao | null; natureza: 'mensal' | 'entrada' | 'venda' }) {
  if (!foto) return null;
  const dif = foto[`dif_${natureza}`];
  return <div className={cn('text-right text-[11px] text-muted-foreground tabular-nums', Number(dif) > 0 && 'text-warning')}>proj. {brl(foto[`proj_${natureza}`])} ({desvioBRL(dif)})</div>;
}
export function StatusConferencia({ linha }: { linha: { status: string | null; qtde_medida: number | null; divergencia_valor: number | null; fonte_medida: string | null } }) {
  return <TooltipProvider><Tooltip><TooltipTrigger asChild><span className="inline-flex flex-wrap items-center gap-1"><Badge variant="outline" className={cn('px-1 py-0 text-[10px]', linha.status === 'divergente' && 'border-warning/40 text-warning', linha.status === 'ok' && 'text-success')}>{linha.status ?? 'pendente'}</Badge>{linha.status === 'divergente' && <span className="text-[11px] text-warning">medido {linha.qtde_medida == null ? '—' : linha.qtde_medida.toLocaleString('pt-BR')} · dif {desvioBRL(linha.divergencia_valor)}</span>}</span></TooltipTrigger><TooltipContent>Fonte: {linha.fonte_medida ?? '—'}</TooltipContent></Tooltip></TooltipProvider>;
}
