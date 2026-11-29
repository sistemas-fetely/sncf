// Destinos › Mercado Livre (ETAPA 2 ML-PLANILHA): só "cadastrar o que falta" — produtos ativos sem anúncio no ML,
// com a categoria do ML resolvida por vw_ml_ficha_produto. Base do gerador de anúncio novo (Etapa 3).
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { ProdutoMiniatura, useImagensProduto } from '@/components/venda-direta/ProdutoMiniatura';
import { bateBusca } from '@/lib/marketplace/anunciosMl';
import { AnunciarEmMassaMl } from '@/components/acervo/AnunciarEmMassaMl';

interface SemAnuncio { sku: string; cod_cadastro: string | null; nome_comercial: string | null; preco_varejo: number | null }
interface Ficha { sku: string; categoria_path: string | null; sem_categoria: boolean }

export function ProdutosSemAnuncioMl() {
  const [nav, setNav] = useEstadoTela({ q: '', semcat: '' }, { replaceKeys: ['q'] });
  const q = useQuery({
    queryKey: ['ml-sem-anuncio-destinos'],
    queryFn: async () => {
      const [lista, fichas] = await Promise.all([
        buscarTodos<SemAnuncio>(() => (supabase as any).from('vw_ml_sem_anuncio').select('sku,cod_cadastro,nome_comercial,preco_varejo'), ['sku']),
        buscarTodos<Ficha>(() => (supabase as any).from('vw_ml_ficha_produto').select('sku,categoria_path,sem_categoria'), ['sku']),
      ]);
      return { lista, porSku: new Map(fichas.map(f => [f.sku, f])) };
    },
  });
  const linhas = useMemo(() => (q.data?.lista ?? []).filter(s => {
    if (!bateBusca(nav.q, s.sku, s.nome_comercial, s.cod_cadastro)) return false;
    if (nav.semcat === '1') { const f = q.data!.porSku.get(s.sku); return !f || f.sem_categoria; }
    return true;
  }), [q.data, nav.q, nav.semcat]);
  const semCat = useMemo(() => (q.data?.lista ?? []).filter(s => { const f = q.data!.porSku.get(s.sku); return !f || f.sem_categoria; }).length, [q.data]);
  const imagens = useImagensProduto(linhas.slice(0, 300).map(s => s.sku));

  return <div className="space-y-3">
    <AnunciarEmMassaMl />
    <p className="text-sm text-muted-foreground">Produtos ativos que ainda não têm anúncio no Mercado Livre, com a categoria do ML de cada um.</p>
    {q.error && <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center gap-2">
      <Input className="w-[280px]" aria-label="Buscar produtos sem anúncio" placeholder="Buscar por SKU, código ou nome…" value={nav.q} onChange={e => setNav({ q: e.target.value })} />
      <label className="inline-flex items-center gap-2 text-xs">
        <input type="checkbox" checked={nav.semcat === '1'} onChange={e => setNav({ semcat: e.target.checked ? '1' : '' })} />Só sem categoria ({semCat})
      </label>
      <span className="text-xs text-muted-foreground">{linhas.length} produto(s)</span>
    </div>
    <div className="overflow-x-auto rounded-md border bg-card">
      {q.isPending ? <div className="space-y-2 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-8 w-full" />)}</div>
      : <Table className="text-xs">
        <TableHeader><TableRow><TableHead className="w-12">Foto</TableHead><TableHead>Código · SKU</TableHead><TableHead>Nome</TableHead><TableHead>Categoria no ML</TableHead><TableHead className="text-right">Preço varejo</TableHead></TableRow></TableHeader>
        <TableBody>
          {linhas.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">Nenhum produto sem anúncio neste filtro.</TableCell></TableRow>}
          {linhas.map(s => { const f = q.data?.porSku.get(s.sku); return <TableRow key={s.sku}>
            <TableCell><ProdutoMiniatura img={imagens.data?.get(s.sku)} tamanho={36} /></TableCell>
            <TableCell className="font-mono">{s.cod_cadastro ?? '—'}<div className="text-[11px] text-muted-foreground">{s.sku}</div></TableCell>
            <TableCell>{s.nome_comercial}</TableCell>
            <TableCell className="max-w-[360px]">{f && !f.sem_categoria ? <span className="block truncate" title={f.categoria_path ?? ''}>{f.categoria_path}</span>
              : <Badge variant="outline" className="border-warning/50 font-normal text-warning-strong">sem categoria</Badge>}</TableCell>
            <TableCell className="text-right tabular-nums">{s.preco_varejo != null ? formatBRL(s.preco_varejo) : ''}</TableCell>
          </TableRow>; })}
        </TableBody>
      </Table>}
    </div>
  </div>;
}
