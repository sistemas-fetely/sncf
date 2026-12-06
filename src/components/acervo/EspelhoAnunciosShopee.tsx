// Destinos › Shopee — espelho dos anúncios lidos pelo Bling (SHOPEE-ESPELHO, Flávio 06/12/2026).
// Cartões no padrão da aba ML; clicar filtra a lista abaixo, clicar de novo limpa. Só leitura.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CodProduto } from '@/components/produto/CodProduto';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { correspondeEspelho, type AnuncioEspelho, type CartaoEspelhoShopee } from '@/lib/acervo/espelhoShopee';

interface SemAnuncio { sku: string; cod_cadastro: string; nome_comercial: string | null; colecao: string | null }
const CARTOES: { chave: CartaoEspelhoShopee; rotulo: string }[] = [
  { chave: 'no_ar', rotulo: 'Anúncios no ar' },
  { chave: 'sem_vinculo', rotulo: 'Sem produto vinculado no Bling' },
  { chave: 'preco_diferente', rotulo: 'Preço diferente' },
  { chave: 'sem_anuncio', rotulo: 'Produtos elegíveis sem anúncio' },
];

export function EspelhoAnunciosShopee() {
  const [nav, setNav] = useEstadoTela({ shopee_espelho: '' });
  const q = useQuery({
    queryKey: ['shopee-espelho-anuncios'],
    queryFn: async () => {
      const [anuncios, sem] = await Promise.all([
        buscarTodos<AnuncioEspelho>(() => (supabase as any).from('vw_shopee_anuncio_espelho').select('id,titulo,sku,cod_cadastro,preco,preco_esperado,no_ar,sem_vinculo,preco_diferente'), ['id']),
        buscarTodos<SemAnuncio>(() => (supabase as any).from('vw_shopee_elegivel_sem_anuncio').select('sku,cod_cadastro,nome_comercial,colecao'), ['sku']),
      ]);
      return { anuncios, sem };
    },
  });
  const ativo = nav.shopee_espelho as CartaoEspelhoShopee | '';
  const anuncios = q.data?.anuncios ?? [], sem = q.data?.sem ?? [];
  const contar = (c: CartaoEspelhoShopee) => c === 'sem_anuncio' ? sem.length : anuncios.filter(a => correspondeEspelho(a, c)).length;

  return <div className="rounded-lg border bg-card p-3 space-y-3">
    <div className="text-sm font-medium">Anúncios na Shopee (lidos pelo Bling)</div>
    {q.error && <p className="text-sm text-destructive">Falha ao ler o espelho: {formatError(q.error)}</p>}
    <div className="flex flex-wrap gap-2">
      {CARTOES.map(c => {
        const on = ativo === c.chave;
        return <button key={c.chave} type="button" aria-pressed={on} onClick={() => setNav({ shopee_espelho: on ? '' : c.chave })}
          className={`rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50 ${on ? 'border-primary ring-1 ring-primary bg-primary/5' : 'border-border'}`}>
          <div className="text-xl font-medium tabular-nums">{q.isLoading ? '…' : contar(c.chave)}</div>
          <div className="text-[11px] text-muted-foreground">{c.rotulo}</div>
        </button>;
      })}
    </div>
    {ativo === 'sem_anuncio' && <Table className="text-sm">
      <TableHeader className="bg-muted"><TableRow><TableHead>Código</TableHead><TableHead>Produto</TableHead><TableHead>Coleção</TableHead></TableRow></TableHeader>
      <TableBody>
        {sem.length === 0 && <TableRow><TableCell colSpan={3} className="py-4 text-center text-muted-foreground">Nenhum produto neste filtro.</TableCell></TableRow>}
        {sem.map(s => <TableRow key={s.sku}><TableCell><CodProduto chave={s.sku} /></TableCell><TableCell>{s.nome_comercial ?? '—'}</TableCell><TableCell>{s.colecao ?? '—'}</TableCell></TableRow>)}
      </TableBody>
    </Table>}
    {ativo && ativo !== 'sem_anuncio' && <Table className="text-sm">
      <TableHeader className="bg-muted"><TableRow><TableHead>Anúncio</TableHead><TableHead>Produto</TableHead><TableHead className="text-right">Preço</TableHead><TableHead className="text-right">Esperado</TableHead></TableRow></TableHeader>
      <TableBody>
        {(() => { const l = anuncios.filter(a => correspondeEspelho(a, ativo)); return l.length === 0
          ? <TableRow><TableCell colSpan={4} className="py-4 text-center text-muted-foreground">Nenhum anúncio neste filtro.</TableCell></TableRow>
          : l.map(a => <TableRow key={a.id}>
            <TableCell className="max-w-[320px] break-words">{a.titulo ?? '—'}</TableCell>
            <TableCell>{a.sku ? <CodProduto chave={a.sku} /> : <span className="text-destructive">Sem estoque vinculado</span>}</TableCell>
            <TableCell className="text-right tabular-nums">{a.preco != null ? formatBRL(a.preco) : '—'}</TableCell>
            <TableCell className="text-right tabular-nums">{a.preco_esperado != null ? formatBRL(a.preco_esperado) : '—'}</TableCell>
          </TableRow>); })()}
      </TableBody>
    </Table>}
  </div>;
}
