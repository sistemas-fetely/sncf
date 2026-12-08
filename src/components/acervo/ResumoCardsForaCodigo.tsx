import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { formatError } from '@/lib/format-error';

type Linha = { classe: string; nascido_em: string | null };

export function resumirForaCodigo(linhas: Linha[]) {
  const alvo = linhas.filter((l) => l.classe === 'duplicado_sku_interno' || l.classe === 'desconhecido');
  const ultimo = alvo.map((l) => l.nascido_em).filter(Boolean).sort().at(-1) ?? null;
  return {
    duplicados: linhas.filter((l) => l.classe === 'duplicado_sku_interno').length,
    desconhecidos: linhas.filter((l) => l.classe === 'desconhecido').length,
    ultimo,
  };
}

/** Resumo da Conciliação › Bling: cards ativos fora do código de cadastro (alerta diário). */
export function ResumoCardsForaCodigo() {
  const q = useQuery({
    queryKey: ['bling-card-fora-do-codigo'],
    queryFn: async () => {
      const { data, error } = await supabase.from('vw_bling_card_fora_do_codigo').select('classe,nascido_em');
      if (error) throw error;
      return resumirForaCodigo((data ?? []) as Linha[]);
    },
  });
  if (q.error) return <p className="text-xs text-destructive">Não foi possível contar os cards fora do código: {formatError(q.error)}</p>;
  if (!q.data) return null;
  const { duplicados, desconhecidos, ultimo } = q.data;
  return <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-3 text-xs card-shadow" aria-label="Cards do Bling fora do código de cadastro">
    <span className="font-medium">Cards fora do código de cadastro</span>
    <Badge variant={duplicados ? 'destructive' : 'outline'} className="font-normal">{duplicados} duplicados (SKU interno)</Badge>
    <Badge variant={desconhecidos ? 'destructive' : 'outline'} className="font-normal">{desconhecidos} desconhecidos</Badge>
    <span className="text-muted-foreground">Último nascimento: {ultimo ? new Date(ultimo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</span>
  </div>;
}
