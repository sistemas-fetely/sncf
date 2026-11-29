import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { KpiPill } from '@/components/shared/KpiPill';
import { SortableTableHead, ordenarPor, type SortState } from '@/components/shared/SortableTableHead';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHeader, TableRow, TableHead } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Selo, type EstadoSelo } from '@/components/ui/selo';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { lerOrdemKD, escreverOrdemKD } from '@/lib/navegacao/codecUrl';
import { usePermissaoAcaoOuSuperAdmin } from '@/hooks/usePermissaoAcao';
import { formatBRL } from '@/lib/format-currency';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { ProdutoMiniatura, useImagensProduto } from '@/components/venda-direta/ProdutoMiniatura';
import { MiniFoto } from '@/components/acervo/MiniFotoProduto';
import { precoMlTexto } from '@/lib/acervo/mesaMl';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { FluxoPlanilhaMl, PrecoMlEditavel, useEstadoPlanilhaMl } from '@/components/acervo/PlanilhaMlFluxo';
import { chaveCelula, estadoAlvo, precoDifere, type CelulaMarcada } from '@/lib/marketplace/mlPlanilhaGeracao';
import { atacadoTexto, envioTexto, soNoMl, type AnuncioPlanilha } from '@/lib/marketplace/mlPlanilha';
import { RECORTES_ML, RECORTES_DESTINOS_ML, bateBusca, contarRecortes, noRecorte, type AnuncioMl, type RecorteMl } from '@/lib/marketplace/anunciosMl';

interface SemAnuncio { sku: string; cod_cadastro: string | null; nome_comercial: string | null; preco_varejo: number | null }
const COR_PILULA: Record<RecorteMl, 'emerald' | 'amber' | 'blue' | 'gray' | 'violet' | 'admin'> = {
  anunciado: 'emerald', pausado: 'amber', sem_anuncio: 'violet', preco_diferente: 'amber', vinculo_quebrado: 'admin', revisao: 'blue', encerrado: 'gray',
};
const ESTADOS: EstadoSelo[] = ['success', 'warning', 'destructive', 'info', 'muted'];
type Col = 'titulo' | 'preco' | 'visto_em';
interface ProdutoMl { sku: string; foto_url: string | null; foto_origem: string | null; saldo_disponivel: number | null }

function useAnunciosMl() {
  return useQuery({
    queryKey: ['ml-anuncios'],
    queryFn: async () => {
      const [anuncios, semAnuncio, exec] = await Promise.all([
        buscarTodos<AnuncioMl>(() => (supabase as any).from('vw_ml_anuncio_gestao').select('*'), ['id']),
        buscarTodos<SemAnuncio>(() => (supabase as any).from('vw_ml_sem_anuncio').select('sku,cod_cadastro,nome_comercial,preco_varejo'), ['sku']),
        supabase.from('bling_anuncio_sync_execucao').select('terminado_em,erro,iniciado_em').order('iniciado_em', { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (exec.error) throw exec.error;
      return { anuncios, semAnuncio, ultima: exec.data };
    },
  });
}
type LinhaPlanilha = AnuncioPlanilha & { preco: number | null; estado: string | null; leitura_id: string | null; titulo: string | null };
interface FichaMl { mlb: string; sku: string | null; titulo: string | null; categoria_aba: string | null }
/** Dados da planilha do ML (F0): colunas por MLB e o recorte "Só no Mercado Livre". */
function usePlanilhaMl() {
  return useQuery({
    queryKey: ['ml-planilha'],
    queryFn: async () => {
      const [anuncios, fichas] = await Promise.all([
        buscarTodos<LinhaPlanilha>(() => (supabase as any).from('ml_anuncio_planilha').select('mlb,tipo_anuncio,atacado,categoria,envio_altura_cm,envio_largura_cm,envio_profundidade_cm,envio_peso_kg,preco,estado,leitura_id,titulo'), ['mlb']),
        buscarTodos<FichaMl>(() => (supabase as any).from('ml_ficha_planilha').select('mlb,sku,titulo,categoria_aba'), ['mlb']),
      ]);
      return { porMlb: new Map(anuncios.map(a => [a.mlb, a])), fichas };
    },
  });
}

export function AnunciosMl() {
  const q = useAnunciosMl();
  const qc = useQueryClient();
  const sincronizar = usePermissaoAcaoOuSuperAdmin('acao.marketplace.sincronizar');
  const editarPreco = usePermissaoAcaoOuSuperAdmin('acao.produto_corrigir_externo');
  // Processo único pela planilha (29/11/2026): células marcadas (PRICE/STATUS) viram a planilha devolvida ao ML.
  const estadoPlanilha = useEstadoPlanilhaMl();
  const leituraId = estadoPlanilha.data?.leitura?.id ?? null;
  const [marcadas, setMarcadas] = useState<Map<string, CelulaMarcada>>(new Map());
  const alternar = (c: CelulaMarcada) => setMarcadas(m => { const n = new Map(m); const k = chaveCelula(c.mlb, c.campo); if (n.has(k)) n.delete(k); else n.set(k, c); return n; });
  const [estado, setEstado] = useEstadoTela({ recorte: 'anunciado', q: '', ordemAn: '' }, { replaceKeys: ['q'] });
  const soMl = estado.recorte === 'so_ml';
  const recorte = (RECORTES_DESTINOS_ML.includes(estado.recorte as RecorteMl) ? estado.recorte : 'anunciado') as RecorteMl;
  const planilha = usePlanilhaMl();
  const listaSoMl = useMemo(() => {
    const noBling = new Set((q.data?.anuncios ?? []).map(a => a.anuncio_loja_id).filter(Boolean) as string[]);
    return soNoMl(planilha.data?.fichas ?? [], noBling).filter(f => bateBusca(estado.q, f.mlb, f.sku, f.titulo));
  }, [planilha.data, q.data, estado.q]);
  const ler = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('bling-anuncios-sync', { body: {} });
      if (error) {
        const ctx = (error as any).context;
        const corpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
        throw new Error(corpo?.erro ?? error.message);
      }
      if (!data?.ok) throw new Error(data?.erro ?? 'Leitura falhou sem mensagem.');
      return data;
    },
    onSuccess: async d => {
      await qc.invalidateQueries({ queryKey: ['ml-anuncios'] });
      toast.success(`Leitura concluída: ${d.total_lidos} anúncios, ${d.total_novos} novos, ${d.total_alterados} alterados, ${d.total_sumidos} sumidos.`);
    },
    onError: e => toast.error(formatError(e)),
  });

  const bruto = lerOrdemKD(estado.ordemAn);
  const sort: SortState<Col> | null = bruto ? { column: bruto.key as Col, direction: bruto.dir } : null;
  const contagem = useMemo(() => contarRecortes(q.data?.anuncios ?? [], q.data?.semAnuncio.length ?? 0), [q.data]);
  const linhas = useMemo(() => {
    const lista = (q.data?.anuncios ?? []).filter(a => noRecorte(a, recorte) && bateBusca(estado.q, a.sku, a.titulo, a.anuncio_loja_id, a.cod_cadastro));
    return ordenarPor(lista, sort, {
      titulo: a => a.titulo, preco: a => a.preco_promocional ?? a.preco, visto_em: a => a.visto_em,
    });
  }, [q.data, recorte, estado.q, sort?.column, sort?.direction]);
  const semAnuncio = useMemo(() => (q.data?.semAnuncio ?? []).filter(s => bateBusca(estado.q, s.sku, s.nome_comercial, s.cod_cadastro)), [q.data, estado.q]);
  const visiveisSku = recorte === 'sem_anuncio' ? semAnuncio.slice(0, 300).map(s => s.sku) : linhas.slice(0, 300).map(a => a.sku).filter(Boolean) as string[];
  const imagens = useImagensProduto(recorte === 'sem_anuncio' ? visiveisSku : []);
  // Foto e saldo disponível (Site SP) vêm da mesma leitura da Mesa (vw_produto_mesa_v2), por SKU visível.
  const produtos = useQuery({
    queryKey: ['ml-anuncios-produtos', visiveisSku],
    enabled: recorte !== 'sem_anuncio' && visiveisSku.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from('vw_produto_mesa_v2').select('sku,foto_url,foto_origem,saldo_disponivel').in('sku', [...new Set(visiveisSku)]);
      if (error) throw error;
      return new Map<string, ProdutoMl>(((data ?? []) as ProdutoMl[]).map(p => [p.sku, p]));
    },
  });
  const [fotoAberta, setFotoAberta] = useState<{ url: string; nome: string } | null>(null);
  const ultima = q.data?.ultima;
  const ordenar = (n: SortState<Col> | null) => setEstado({ ordemAn: escreverOrdemKD(n ? { key: n.column, dir: n.direction } : null) });
  const H = ({ c, children, align }: { c: Col; children: React.ReactNode; align?: 'left' | 'right' }) =>
    <SortableTableHead column={c} sort={sort} onSort={ordenar} align={align}>{children}</SortableTableHead>;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="text-xs text-muted-foreground">
        Última leitura do Bling: {ultima ? (ultima.terminado_em ? fmtDataHora(ultima.terminado_em) : `em andamento desde ${fmtDataHora(ultima.iniciado_em)}`) : 'nunca'}
        {ultima?.erro && <span className="ml-2 text-destructive">Erro: {ultima.erro}</span>}
      </div>
      {sincronizar.permitido && <Button size="sm" variant="outline" disabled={ler.isPending} onClick={() => ler.mutate()}>
        <RefreshCw className={cn('h-4 w-4', ler.isPending && 'animate-spin')} />{ler.isPending ? 'Lendo…' : 'Ler agora'}
      </Button>}
    </div>
    <FluxoPlanilhaMl marcadas={[...marcadas.values()]} podeGerar={sincronizar.permitido} onGerado={() => setMarcadas(new Map())} onLimpar={() => setMarcadas(new Map())} />
    {q.error && <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{formatError(q.error)}</div>}
    <div className="flex flex-wrap gap-2">
      {RECORTES_ML.filter(r => RECORTES_DESTINOS_ML.includes(r.codigo)).map(r => <KpiPill key={r.codigo} label={r.rotulo} count={contagem[r.codigo]} color={COR_PILULA[r.codigo]}
        active={!soMl && recorte === r.codigo} onClick={() => setEstado({ recorte: r.codigo })} />)}
      <KpiPill label="Só no Mercado Livre" count={listaSoMl.length} color="blue" active={soMl} onClick={() => setEstado({ recorte: 'so_ml' })} />
      <span className="self-center text-xs text-muted-foreground">Sem preço ML definido: {(q.data?.anuncios ?? []).filter(a => a.sem_preco_ml).length}</span>
    </div>
    <Input className="w-[280px]" aria-label="Buscar anúncios" placeholder="Buscar por SKU, título ou MLB…" value={estado.q} onChange={e => setEstado({ q: e.target.value })} />
    <Card><CardContent className="p-0 overflow-x-auto">
      {q.isPending ? <div className="space-y-2 p-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-8 w-full" />)}</div>
      : soMl ? <Table className="text-xs">
          <TableHeader><TableRow><TableHead>MLB</TableHead><TableHead>SKU</TableHead><TableHead>Título</TableHead><TableHead>Categoria (aba da ficha)</TableHead></TableRow></TableHeader>
          <TableBody>
            {listaSoMl.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">{planilha.data?.fichas.length ? 'Todo MLB da ficha técnica está no Bling.' : 'Nenhuma ficha técnica lida ainda.'}</TableCell></TableRow>}
            {listaSoMl.map(f => <TableRow key={f.mlb}>
              <TableCell className="font-mono">{f.mlb}</TableCell><TableCell className="font-mono">{f.sku ?? 'sem SKU'}</TableCell>
              <TableCell>{f.titulo}</TableCell><TableCell className="text-muted-foreground">{f.categoria_aba}</TableCell>
            </TableRow>)}
          </TableBody>
        </Table>
      : recorte === 'sem_anuncio' ? <Table className="text-xs">
          <TableHeader><TableRow><TableHead className="w-12">Foto</TableHead><TableHead>SKU</TableHead><TableHead>Nome</TableHead><TableHead className="text-right">Preço varejo</TableHead></TableRow></TableHeader>
          <TableBody>
            {semAnuncio.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Nenhum produto sem anúncio.</TableCell></TableRow>}
            {semAnuncio.map(s => <TableRow key={s.sku}>
              <TableCell><ProdutoMiniatura img={imagens.data?.get(s.sku)} tamanho={36} /></TableCell>
              <TableCell className="font-mono">{s.sku}</TableCell><TableCell>{s.nome_comercial}</TableCell>
              <TableCell className="text-right">{s.preco_varejo != null ? formatBRL(s.preco_varejo) : ''}</TableCell>
            </TableRow>)}
          </TableBody>
        </Table>
      : <Table className="text-xs">
          {/* Padrão da tela de anúncios do Bling (29/11/2026). Preço e Estado viram células marcáveis da planilha do ML. */}
          <TableHeader><TableRow>
            <TableHead className="w-12">Foto</TableHead><H c="titulo">Título do anúncio</H><TableHead>MLB · SKU</TableHead>
            <TableHead>Loja</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Estoque</TableHead>
            <H c="preco" align="right">Preço</H><TableHead className="text-right">Preço ML (SNCF)</TableHead><TableHead>Estado no ML</TableHead><TableHead className="text-right">Fotos</TableHead><H c="visto_em">Lido em</H>
            <TableHead>Tipo</TableHead><TableHead>Atacado</TableHead><TableHead>Categoria no ML</TableHead><TableHead>Envio</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {linhas.length === 0 && <TableRow><TableCell colSpan={15} className="py-6 text-center text-muted-foreground">Nenhum anúncio neste recorte.</TableCell></TableRow>}
            {linhas.map(a => {
              const p = a.sku ? produtos.data?.get(a.sku) : undefined;
              const pl = a.anuncio_loja_id ? planilha.data?.porMlb.get(a.anuncio_loja_id) : undefined;
              const naPlanilha = !!pl && !!leituraId && pl.leitura_id === leituraId;
              const mlb = a.anuncio_loja_id ?? '';
              const kPreco = chaveCelula(mlb, 'PRICE'), kEstado = chaveCelula(mlb, 'STATUS');
              const difere = naPlanilha && precoDifere(pl!.preco, a.preco_ml_sncf);
              const alvo = naPlanilha ? estadoAlvo(pl!.estado) : null;
              const promo = a.preco_promocional != null && a.preco != null && Math.abs(Number(a.preco_promocional) - Number(a.preco)) >= 0.01;
              return <TableRow key={a.id}>
                <TableCell>{a.sku ? <MiniFoto url={p?.foto_url ?? null} origem={p?.foto_origem ?? null} nome={a.nome_comercial ?? a.sku} onAmpliar={(url, nome) => setFotoAberta({ url, nome })} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="max-w-[320px]">{a.titulo}</TableCell>
                <TableCell>
                  <div>{a.url_ml ? <a href={a.url_ml} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-primary hover:underline">{a.anuncio_loja_id}<ExternalLink className="h-3 w-3" /></a> : <span className="font-mono">{a.anuncio_loja_id}</span>}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{a.sku ?? 'sem SKU'}{a.cod_cadastro ? ` · ${a.cod_cadastro}` : ''}</div>
                  {!naPlanilha && leituraId && <div className="text-[11px] text-muted-foreground">fora da planilha de anúncios</div>}
                </TableCell>
                <TableCell className="text-muted-foreground">Mercado Livre</TableCell>
                <TableCell><Selo estado={ESTADOS.includes(a.situacao_cor as EstadoSelo) ? a.situacao_cor as EstadoSelo : 'muted'}>{a.situacao_rotulo ?? `Situação ${a.situacao ?? '?'}`}</Selo></TableCell>
                <TableCell className="text-right tabular-nums">{a.sku && p?.saldo_disponivel != null ? Number(p.saldo_disponivel).toLocaleString('pt-BR') : <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{difere
                  ? <label className={cn('inline-flex cursor-pointer items-center gap-1.5 rounded px-1', marcadas.has(kPreco) && 'bg-primary/10')}>
                      {sincronizar.permitido && <Checkbox aria-label={`Marcar preço de ${mlb}`} checked={marcadas.has(kPreco)} onCheckedChange={() => alternar({ mlb, campo: 'PRICE', valor: Number(a.preco_ml_sncf), de: pl!.preco, titulo: a.titulo })} />}
                      <span>{formatBRL(Number(pl!.preco))} → <span className="font-medium">{formatBRL(Number(a.preco_ml_sncf))}</span></span>
                    </label>
                  : promo ? <span className="font-medium">{precoMlTexto(a.preco, a.preco_promocional)}</span> : (a.preco != null ? formatBRL(a.preco) : '')}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{a.sku ? <PrecoMlEditavel sku={a.sku} valor={a.preco_ml_sncf ?? null} podeEditar={editarPreco.permitido} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="whitespace-nowrap">{!naPlanilha ? <span className="text-muted-foreground">—</span>
                  : marcadas.has(kEstado) ? <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1">{pl!.estado} → <span className="font-medium">{alvo}</span><Button variant="ghost" size="sm" className="h-5 px-1 text-[11px]" onClick={() => alternar({ mlb, campo: 'STATUS', valor: alvo!, de: pl!.estado, titulo: a.titulo })}>desfazer</Button></span>
                  : <span className="inline-flex items-center gap-1">{pl!.estado ?? '—'}{alvo && sincronizar.permitido && <Button variant="outline" size="sm" className="h-5 px-1.5 text-[11px]" onClick={() => alternar({ mlb, campo: 'STATUS', valor: alvo, de: pl!.estado, titulo: a.titulo })}>{alvo === 'Inativo' ? 'Pausar' : 'Reativar'}</Button>}</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{a.qtd_imagens ?? ''}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{fmtDataHora(a.visto_em)}</TableCell>
                <TableCell className="whitespace-nowrap">{pl?.tipo_anuncio ?? ''}</TableCell>
                <TableCell className="whitespace-nowrap">{pl ? atacadoTexto(pl.atacado) : ''}</TableCell>
                <TableCell className="max-w-[200px] truncate" title={pl?.categoria ?? undefined}>{pl?.categoria ?? ''}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{pl ? envioTexto(pl) : ''}</TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table>}
    </CardContent></Card>
    <Dialog open={!!fotoAberta} onOpenChange={o => !o && setFotoAberta(null)}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>{fotoAberta?.nome}</DialogTitle></DialogHeader>{fotoAberta && <img src={fotoAberta.url} alt={fotoAberta.nome} className="max-h-[70vh] w-full rounded-md object-contain" />}</DialogContent></Dialog>
  </div>;
}
