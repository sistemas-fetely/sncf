// Destinos ML: a RPC continua dona da elegibilidade; enriquecimento só após a fila, em lotes.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { buscarImagensProdutos } from '@/hooks/useImagemProduto';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { CodProduto } from '@/components/produto/CodProduto';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { fmtDataHora } from '@/lib/data';
import { ProdutoMiniatura } from '@/components/venda-direta/ProdutoMiniatura';
import { bateBusca } from '@/lib/marketplace/anunciosMl';
import { classificarHistoricoMl, correspondeCartaoMl, type HistoricoMl, type IdentidadeMl, type CartaoMl } from '@/lib/acervo/destinosMl';
import { FiltroColecao, lerColecoesUrl, gravarColecoesUrl } from './BlingCardPainel';
import { AnunciarEmMassaMl } from './AnunciarEmMassaMl';

interface SemAnuncio { sku: string; cod_cadastro: string | null; nome_comercial: string | null; preco_varejo: number | null; categoria_path: string }
interface Cadastro extends IdentidadeMl { colecao: string | null; descricao_produto: string | null }
const CAMPOS_HISTORICO: string = 'id,sku,cod_cadastro,sumiu_em';
const cartoes: { chave: CartaoMl; rotulo: string }[] = [
  { chave: 'todos', rotulo: 'Todos' }, { chave: 'nunca', rotulo: 'Nunca anunciados' },
  { chave: 'reset', rotulo: 'Sumiram no reset' }, { chave: 'foto', rotulo: 'Sem foto' }, { chave: 'descricao', rotulo: 'Sem descrição' },
];

export function ProdutosSemAnuncioMl() {
  const [nav, setNav] = useEstadoTela({ q: '', ml_cartao: 'todos', colecao: '' }, { replaceKeys: ['q'] });
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const q = useQuery({
    queryKey: ['ml-sem-anuncio-destinos'],
    queryFn: async () => {
      const fila = await buscarTodos<SemAnuncio>(() => (supabase as any).from('vw_ml_sem_anuncio').select('sku,cod_cadastro,nome_comercial,preco_varejo,categoria_path'), ['sku']);
      const cadastros: Cadastro[] = [];
      for (let i = 0; i < fila.length; i += 200) {
        cadastros.push(...await buscarTodos<Cadastro>(() => supabase.from('sncf_produtos').select('sku,codigo_externo,cod_cadastro,colecao,descricao_produto').in('sku', fila.slice(i, i + 200).map(s => s.sku)), ['sku']));
      }
      const chaves = [...new Set(cadastros.flatMap(p => [p.sku, p.codigo_externo, p.cod_cadastro]).filter((s): s is string => !!s))];
      const [imagens, historico] = await Promise.all([
        buscarImagensProdutos('sku', fila.map(p => p.sku)),
        (async () => {
          const porId = new Map<number, HistoricoMl>();
          for (let i = 0; i < chaves.length; i += 200) {
            const bloco = chaves.slice(i, i + 200);
            const lotes = await Promise.all(['sku', 'cod_cadastro'].map(campo => buscarTodos<HistoricoMl>(() => (supabase as any).from('bling_anuncio').select(CAMPOS_HISTORICO).in(campo, bloco), ['id'])));
            for (const a of lotes.flat()) porId.set(a.id, a);
          }
          return [...porId.values()];
        })(),
      ]);
      const porSku = new Map(cadastros.map(p => [p.sku, p]));
      return fila.map(l => {
        const p = porSku.get(l.sku);
        if (!p) throw new Error(`${l.sku}: cadastro não encontrado ao enriquecer a fila do ML.`);
        return { ...l, colecao: p.colecao?.trim() ?? '', tem_descricao: !!p.descricao_produto?.trim(), tem_foto: !!imagens.get(l.sku)?.imagem_url,
          imagem: imagens.get(l.sku), ...classificarHistoricoMl(p, historico) };
      });
    },
  });
  const colecaoFiltro = useMemo(() => lerColecoesUrl(nav.colecao), [nav.colecao]);
  const colecoes = useMemo(() => {
    const contagem = new Map<string, number>();
    for (const l of q.data ?? []) if (l.colecao) contagem.set(l.colecao, (contagem.get(l.colecao) ?? 0) + 1);
    return [...contagem.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR'));
  }, [q.data]);
  const base = useMemo(() => (q.data ?? []).filter(s => (!colecaoFiltro.length || colecaoFiltro.includes(s.colecao)) && bateBusca(nav.q, s.sku, s.nome_comercial, s.cod_cadastro)), [q.data, nav.q, colecaoFiltro]);
  const linhas = base.filter(s => correspondeCartaoMl(s, nav.ml_cartao));
  // Seleção fora do filtro é preservada; produtos que saíram da fila não seguem para geração.
  const skusSelecionados = (q.data ?? []).filter(s => selecionados.has(s.sku)).map(s => s.sku);
  const todos = linhas.length > 0 && linhas.every(l => selecionados.has(l.sku));
  const algum = linhas.some(l => selecionados.has(l.sku));
  const alternar = (skus: string[], marcar: boolean) => setSelecionados(atual => {
    const nova = new Set(atual);
    for (const sku of skus) { if (marcar) nova.add(sku); else nova.delete(sku); }
    return nova;
  });

  return <div className="space-y-3">
    <AnunciarEmMassaMl selecionados={skusSelecionados} onOcupadoChange={setOcupado} />
    <p className="text-sm text-muted-foreground">Produtos ativos, com categoria e fora de kits, que ainda não têm anúncio no Mercado Livre. Com seleção, o gerador usa só os selecionados; sem seleção, oferece a lista inteira.</p>
    {q.error && <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>}
    <div className="rounded-lg border bg-card p-3 shadow-sm space-y-3">
      {q.isSuccess && <div className="flex flex-wrap gap-2">
        {cartoes.map(c => {
          const ativo = nav.ml_cartao === c.chave;
          return <button key={c.chave} type="button" aria-pressed={ativo} disabled={ocupado} onClick={() => setNav({ ml_cartao: ativo ? 'todos' : c.chave })}
            className={`rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50 ${ativo ? 'border-primary ring-1 ring-primary bg-primary/5' : 'border-border'}`}>
            <div className="text-xl font-medium tabular-nums">{base.filter(l => correspondeCartaoMl(l, c.chave)).length}</div>
            <div className="text-[11px] text-muted-foreground">{c.rotulo}</div>
          </button>;
        })}
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-[280px]" aria-label="Buscar produtos sem anúncio" placeholder="Buscar por SKU, código ou nome…" value={nav.q} onChange={e => setNav({ q: e.target.value })} />
        <FiltroColecao colecoes={colecoes} selecionadas={colecaoFiltro} onChange={c => setNav({ colecao: gravarColecoesUrl(c) })} />
        {q.isSuccess && <span className="text-xs text-muted-foreground">{linhas.length} produto(s) · {skusSelecionados.length} selecionado(s)</span>}
      </div>
      {q.isPending ? <div className="space-y-2 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-8 w-full" />)}</div>
      : q.isSuccess && <Table className="text-xs">
        <TableHeader className="bg-muted"><TableRow>
          <TableHead className="w-10"><Checkbox aria-label="Selecionar todos do filtro" disabled={ocupado || !linhas.length} checked={todos ? true : algum ? 'indeterminate' : false} onCheckedChange={() => alternar(linhas.map(s => s.sku), !todos)} /></TableHead>
          <TableHead className="w-12">Foto</TableHead><TableHead>Código · SKU</TableHead><TableHead>Nome</TableHead><TableHead>Coleção</TableHead><TableHead>Categoria no ML</TableHead><TableHead>Origem</TableHead><TableHead className="text-right">Preço varejo</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {linhas.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-muted-foreground">Nenhum produto sem anúncio neste filtro.</TableCell></TableRow>}
          {linhas.map(s => <TableRow key={s.sku}>
            <TableCell><Checkbox aria-label={`Selecionar ${s.sku}`} disabled={ocupado} checked={selecionados.has(s.sku)} onCheckedChange={v => alternar([s.sku], v === true)} /></TableCell>
            <TableCell><ProdutoMiniatura img={s.imagem} tamanho={36} /></TableCell>
            <TableCell><CodProduto chave={s.sku} variant="completo" /></TableCell>
            <TableCell className="max-w-[220px] break-words">{s.nome_comercial}</TableCell><TableCell>{s.colecao || '—'}</TableCell>
            <TableCell className="max-w-[260px]"><span className="block truncate" title={s.categoria_path}>{s.categoria_path}</span></TableCell>
            <TableCell className="max-w-[180px]">{s.sumiu_em ? `Sumiu no reset · ${fmtDataHora(s.sumiu_em)}` : s.nunca_anunciado ? 'Nunca anunciado' : 'Com histórico'}</TableCell>
            <TableCell className="text-right tabular-nums">{s.preco_varejo != null ? formatBRL(s.preco_varejo) : ''}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>}
    </div>
  </div>;
}
