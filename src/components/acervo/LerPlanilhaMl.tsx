// Diálogo "Ler planilha do Mercado Livre" (F0, 29/11/2026): aceita Anúncios e Fichas técnicas; grava só nas tabelas ml_*_planilha.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { BarraEtapas } from './BarraEtapas';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';

const ROTULO = { anuncios: 'Anúncios', fichas: 'Fichas técnicas' } as const;

export function LerPlanilhaMl() {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [resultados, setResultados] = useState<any[]>([]);
  const [etapa, setEtapa] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const ultimas = useQuery({
    queryKey: ['ml-planilha-ultimas'], enabled: aberto,
    queryFn: async () => {
      const out: Record<string, string | null> = {};
      for (const t of ['anuncios', 'fichas']) {
        const { data, error } = await supabase.from('ml_planilha_leitura').select('lido_em').eq('tipo', t).order('lido_em', { ascending: false }).limit(1).maybeSingle();
        if (error) throw error;
        out[t] = data?.lido_em ?? null;
      }
      return out;
    },
  });
  const ler = useMutation({
    mutationFn: async () => {
      const res: any[] = [];
      setErro(null);
      for (const [i, f] of arquivos.entries()) {
        const de = arquivos.length > 1 ? ` (${i + 1}/${arquivos.length})` : '';
        setEtapa(`Enviando e lendo ${f.name}${de}…`);
        const fd = new FormData(); fd.append('arquivo', f);
        const { data, error } = await supabase.functions.invoke('ml-planilha-ler', { body: fd });
        if (error) {
          const ctx = (error as any).context;
          const corpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
          throw new Error(`${f.name}: ${corpo?.erro ?? error.message}`);
        }
        if (!data?.ok) throw new Error(`${f.name}: ${data?.erro ?? 'leitura falhou sem mensagem'}`);
        res.push({ arquivo: f.name, ...data });
      }
      setEtapa('Atualizando a conciliação…');
      return res;
    },
    onSuccess: async r => { setEtapa(null); setResultados(r); setArquivos([]); await qc.invalidateQueries({ queryKey: ['ml-planilha'] }); await qc.invalidateQueries({ queryKey: ['ml-planilha-ultimas'] }); toast.success('Planilha lida.'); },
    onError: e => { setEtapa(null); setErro(`Falha na leitura: ${formatError(e)}`); toast.error(formatError(e)); },
  });
  return <>
    <Button size="sm" variant="outline" onClick={() => { setResultados([]); setErro(null); setAberto(true); }}><FileSpreadsheet className="h-4 w-4" />Ler planilha do Mercado Livre</Button>
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Ler planilha do Mercado Livre</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">Envie as planilhas "Modifique seus anúncios" baixadas do painel do Mercado Livre: Anúncios e/ou Fichas técnicas.</p>
          <div className="text-xs text-muted-foreground">
            {(['anuncios', 'fichas'] as const).map(t => <div key={t}>Última leitura de {ROTULO[t]}: {ultimas.data?.[t] ? fmtDataHora(ultimas.data[t]!) : 'nunca'}</div>)}
          </div>
          <Input type="file" accept=".xlsx" multiple aria-label="Planilhas do Mercado Livre" disabled={ler.isPending} onChange={e => setArquivos(Array.from(e.target.files ?? []))} />
          <BarraEtapas etapa={etapa} erro={erro} />
          {resultados.map(r => <div key={r.leitura_id} className="rounded-md border p-2 text-xs">
            <div className="font-medium">{ROTULO[r.tipo as keyof typeof ROTULO]} · {r.arquivo}</div>
            <div>{r.lidos} lidos · {r.novos} novos · {r.alterados} alterados · {r.sem_sku} sem SKU · {r.fora_do_bling} fora do Bling</div>
            {Array.isArray(r.avisos) && r.avisos.map((aviso: string) => <div key={aviso} className="mt-1 break-words text-muted-foreground">Aviso: {aviso}</div>)}
          </div>)}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={ler.isPending} onClick={() => setAberto(false)}>Fechar</Button>
          <Button disabled={!arquivos.length || ler.isPending} onClick={() => ler.mutate()}>{ler.isPending ? 'Lendo…' : `Ler ${arquivos.length || ''} planilha${arquivos.length > 1 ? 's' : ''}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
