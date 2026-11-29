// Destinos › Mercado Livre (ETAPA 2 ML-PLANILHA): só "cadastrar o que falta" — produtos ativos sem anúncio no ML,
// com a categoria do ML resolvida por vw_ml_ficha_produto. Base do gerador de anúncio novo (Etapa 3).
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { ProdutoMiniatura, useImagensProduto } from '@/components/venda-direta/ProdutoMiniatura';
import { bateBusca } from '@/lib/marketplace/anunciosMl';
import { AnunciarEmMassaMl } from '@/components/acervo/AnunciarEmMassaMl';

interface SemAnuncio { sku: string; cod_cadastro: string | null; nome_comercial: string | null; preco_varejo: number | null; categoria_path: string }

export function ProdutosSemAnuncioMl() {
  const [nav, setNav] = useEstadoTela({ q: '' }, { replaceKeys: ['q'] });
  const q = useQuery({
    queryKey: ['ml-sem-anuncio-destinos'],
    queryFn: () => buscarTodos<SemAnuncio>(() => (supabase as any).from('vw_ml_sem_anuncio').select('sku,cod_cadastro,nome_comercial,preco_varejo,categoria_path'), ['sku']),
  });
  const linhas = useMemo(() => (q.data ?? []).filter(s => bateBusca(nav.q, s.sku, s.nome_comercial, s.cod_cadastro)), [q.data, nav.q]);
  const imagens = useImagensProduto(linhas.slice(0, 300).map(s => s.sku));

  return <div className="space-y-3">
    <AnunciarEmMassaMl />
    <p className="text-sm text-muted-foreground">Produtos ativos, com categoria e fora de kits, que ainda não têm anúncio no Mercado Livre. O gerador usa esta mesma lista.</p>
    {q.error && <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center gap-2">
      <Input className="w-[280px]" aria-label="Buscar produtos sem anúncio" placeholder="Buscar por SKU, código ou nome…" value={nav.q} onChange={e => setNav({ q: e.target.value })} />
      <span className="text-xs text-muted-foreground">{linhas.length} produto(s)</span>
    </div>
    <div className="rounded-lg border bg-card shadow-sm">
      {q.isPending ? <div className="space-y-2 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-8 w-full" />)}</div>
      : <Table className="text-xs">
        <TableHeader className="bg-muted/60"><TableRow><TableHead className="w-12">Foto</TableHead><TableHead>Código · SKU</TableHead><TableHead>Nome</TableHead><TableHead>Categoria no ML</TableHead><TableHead className="text-right">Preço varejo</TableHead></TableRow></TableHeader>
        <TableBody>
          {linhas.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">Nenhum produto sem anúncio neste filtro.</TableCell></TableRow>}
          {linhas.map(s => <TableRow key={s.sku}>
            <TableCell><ProdutoMiniatura img={imagens.data?.get(s.sku)} tamanho={36} /></TableCell>
            <TableCell className="font-mono">{s.cod_cadastro ?? '—'}<div className="text-[11px] text-muted-foreground">{s.sku}</div></TableCell>
            <TableCell>{s.nome_comercial}</TableCell>
            <TableCell className="max-w-[360px]"><span className="block truncate" title={s.categoria_path}>{s.categoria_path}</span></TableCell>
            <TableCell className="text-right tabular-nums">{s.preco_varejo != null ? formatBRL(s.preco_varejo) : ''}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>}
    </div>
  </div>;
}
