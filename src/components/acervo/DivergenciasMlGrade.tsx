// Conciliação › Mercado Livre (29/11/2026, ETAPA 2 ML-PLANILHA): grade no padrão Bling/Shopify —
// caixinha na 1ª coluna, célula por campo divergente (Preço, Estado) e o fluxo Ler/Gerar planilha.
// Regras das edges (ml-planilha-ler / ml-planilha-gerar) não mudam: aqui só se marca o que vai na planilha.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { KpiPill } from '@/components/shared/KpiPill';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { usePermissaoAcaoOuSuperAdmin } from '@/hooks/usePermissaoAcao';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { FluxoPlanilhaMl, PrecoMlEditavel, useEstadoPlanilhaMl } from '@/components/acervo/PlanilhaMlFluxo';
import { chaveCelula, estadoAlvo, precoDifere, type CelulaMarcada } from '@/lib/marketplace/mlPlanilhaGeracao';
import { bateBusca, type AnuncioMl } from '@/lib/marketplace/anunciosMl';

type Recorte = 'preco_diferente' | 'vinculo_quebrado' | 'sem_preco_ml' | 'todos';
const RECORTES: { codigo: Recorte; rotulo: string; cor: 'amber' | 'admin' | 'violet' | 'gray' }[] = [
  { codigo: 'preco_diferente', rotulo: 'Preço diferente', cor: 'amber' },
  { codigo: 'vinculo_quebrado', rotulo: 'Vínculo quebrado', cor: 'admin' },
  { codigo: 'sem_preco_ml', rotulo: 'Sem preço ML definido', cor: 'violet' },
  { codigo: 'todos', rotulo: 'Todos (pausar/reativar)', cor: 'gray' },
];
const POR_PAGINA = 100;
interface LinhaPl { mlb: string; preco: number | null; estado: string | null; leitura_id: string | null }

const noRecorte = (a: AnuncioMl, r: Recorte) => r === 'todos' ? true : r === 'preco_diferente' ? a.preco_diferente : r === 'vinculo_quebrado' ? a.recorte === 'vinculo_quebrado' : !!a.sem_preco_ml && !!a.sku;

export function DivergenciasMlGrade() {
  const sincronizar = usePermissaoAcaoOuSuperAdmin('acao.marketplace.sincronizar');
  const editarPreco = usePermissaoAcaoOuSuperAdmin('acao.produto_corrigir_externo');
  const estadoPl = useEstadoPlanilhaMl();
  const leituraId = estadoPl.data?.leitura?.id ?? null;
  const [nav, setNav] = useEstadoTela({ mlr: 'preco_diferente', mlq: '', mlp: 1 }, { replaceKeys: ['mlq'] });
  const recorte = (RECORTES.some(r => r.codigo === nav.mlr) ? nav.mlr : 'preco_diferente') as Recorte;
  const [marcadas, setMarcadas] = useState<Map<string, CelulaMarcada>>(new Map());

  const dados = useQuery({
    queryKey: ['ml-anuncios', 'conciliacao'],
    queryFn: async () => {
      const [anuncios, pl] = await Promise.all([
        buscarTodos<AnuncioMl>(() => (supabase as any).from('vw_ml_anuncio_gestao').select('*'), ['id']),
        buscarTodos<LinhaPl>(() => (supabase as any).from('ml_anuncio_planilha').select('mlb,preco,estado,leitura_id'), ['mlb']),
      ]);
      return { anuncios, porMlb: new Map(pl.map(p => [p.mlb, p])) };
    },
  });

  const linhaInfo = (a: AnuncioMl) => {
    const mlb = a.anuncio_loja_id ?? '';
    const pl = mlb ? dados.data?.porMlb.get(mlb) : undefined;
    const naPlanilha = !!pl && !!leituraId && pl.leitura_id === leituraId;
    const difere = naPlanilha && precoDifere(pl!.preco, a.preco_ml_sncf);
    return { mlb, pl, naPlanilha, difere, alvo: naPlanilha ? estadoAlvo(pl!.estado) : null };
  };
  const celulaPreco = (a: AnuncioMl): CelulaMarcada | null => {
    const i = linhaInfo(a);
    return i.difere ? { mlb: i.mlb, campo: 'PRICE', valor: Number(a.preco_ml_sncf), de: i.pl!.preco, titulo: a.titulo } : null;
  };

  const contagem = useMemo(() => Object.fromEntries(RECORTES.map(r => [r.codigo, (dados.data?.anuncios ?? []).filter(a => noRecorte(a, r.codigo)).length])) as Record<Recorte, number>, [dados.data]);
  const filtradas = useMemo(() => (dados.data?.anuncios ?? []).filter(a => noRecorte(a, recorte) && bateBusca(nav.mlq, a.sku, a.titulo, a.anuncio_loja_id, a.cod_cadastro)), [dados.data, recorte, nav.mlq]);
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const pagina = Math.min(Math.max(1, Number(nav.mlp) || 1), paginas);
  const visiveis = filtradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  const alternar = (c: CelulaMarcada) => setMarcadas(m => { const n = new Map(m); const k = chaveCelula(c.mlb, c.campo); if (n.has(k)) n.delete(k); else n.set(k, c); return n; });
  const marcarVarios = (lista: AnuncioMl[], ligar: boolean) => setMarcadas(m => {
    const n = new Map(m);
    for (const a of lista) { const c = celulaPreco(a); if (!c) continue; const k = chaveCelula(c.mlb, c.campo); if (ligar) n.set(k, c); else n.delete(k); }
    return n;
  });
  const marcaveisVisiveis = visiveis.filter(a => celulaPreco(a));
  const marcaveisFiltro = filtradas.filter(a => celulaPreco(a));
  const todosVisiveis = marcaveisVisiveis.length > 0 && marcaveisVisiveis.every(a => marcadas.has(chaveCelula(a.anuncio_loja_id!, 'PRICE')));
  const algumVisivel = marcaveisVisiveis.some(a => marcadas.has(chaveCelula(a.anuncio_loja_id!, 'PRICE')));
  const foraDaPlanilha = [...marcadas.values()].filter(c => { const p = dados.data?.porMlb.get(c.mlb); return !p || p.leitura_id !== leituraId; }).length;

  return <div className="space-y-3">
    <FluxoPlanilhaMl marcadas={[...marcadas.values()]} foraDaPlanilha={foraDaPlanilha} podeGerar={sincronizar.permitido} onGerado={() => setMarcadas(new Map())} onLimpar={() => setMarcadas(new Map())} />
    {dados.error && <Alert variant="destructive"><AlertDescription>Não foi possível ler os anúncios do Mercado Livre: {formatError(dados.error)}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center gap-2">
      {RECORTES.map(r => <KpiPill key={r.codigo} label={r.rotulo} count={contagem[r.codigo] ?? 0} color={r.cor} active={recorte === r.codigo} onClick={() => setNav({ mlr: r.codigo, mlp: 1 })} />)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Input className="w-[280px]" aria-label="Buscar anúncios" placeholder="Buscar por SKU, título ou MLB…" value={nav.mlq} onChange={e => setNav({ mlq: e.target.value, mlp: 1 })} />
      {sincronizar.permitido && marcaveisFiltro.length > 0 && <Button size="sm" variant="outline" onClick={() => marcarVarios(marcaveisFiltro, true)}>Selecionar todos do filtro ({marcaveisFiltro.length})</Button>}
      {marcadas.size > 0 && <span className="text-xs text-muted-foreground">{marcadas.size} {marcadas.size === 1 ? 'célula marcada' : 'células marcadas'}</span>}
    </div>
    <div className="rounded-lg border bg-card shadow-sm">
      {dados.isPending ? <div className="space-y-2 p-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-8 w-full" />)}</div>
      : <Table className="text-xs">
        <TableHeader className="bg-muted/60"><TableRow>
          <TableHead className="w-10">{sincronizar.permitido && <Checkbox aria-label="Selecionar todos da página" disabled={!marcaveisVisiveis.length}
            checked={todosVisiveis ? true : algumVisivel ? 'indeterminate' : false} onCheckedChange={() => marcarVarios(marcaveisVisiveis, !todosVisiveis)} />}</TableHead>
          <TableHead>Anúncio</TableHead><TableHead>MLB · SKU</TableHead>
          <TableHead className="text-right">Preço (ML → SNCF)</TableHead><TableHead className="text-right">Preço ML (SNCF)</TableHead><TableHead>Estado no ML</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {visiveis.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">{nav.mlq ? 'Nenhum anúncio bate com a busca.' : 'Nenhuma divergência neste recorte.'}</TableCell></TableRow>}
          {visiveis.map(a => {
            const i = linhaInfo(a);
            const c = celulaPreco(a);
            const kP = chaveCelula(i.mlb, 'PRICE'), kE = chaveCelula(i.mlb, 'STATUS');
            const marcadaP = marcadas.has(kP);
            return <TableRow key={a.id} className={cn((marcadaP || marcadas.has(kE)) && 'bg-primary/5')}>
              <TableCell>{sincronizar.permitido && <Checkbox aria-label={`Marcar ${i.mlb}`} disabled={!c} checked={marcadaP} onCheckedChange={() => c && alternar(c)} />}</TableCell>
              <TableCell className="max-w-[320px]">{a.titulo}</TableCell>
              <TableCell>
                <div>{a.url_ml ? <a href={a.url_ml} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-primary hover:underline">{a.anuncio_loja_id}<ExternalLink className="h-3 w-3" /></a> : <span className="font-mono">{a.anuncio_loja_id}</span>}</div>
                <div className="font-mono text-[11px] text-muted-foreground">{a.sku ?? 'sem SKU'}{a.cod_cadastro ? ` · ${a.cod_cadastro}` : ''}</div>
                {leituraId && !i.naPlanilha && <Badge variant="outline" className="mt-1 font-normal text-muted-foreground">fora da planilha</Badge>}
              </TableCell>
              <TableCell className={cn('whitespace-nowrap text-right tabular-nums', i.difere && 'bg-warning/10')}>
                {i.difere ? <span>{formatBRL(Number(i.pl!.preco))} → <span className="font-medium">{formatBRL(Number(a.preco_ml_sncf))}</span></span>
                  : a.preco != null ? formatBRL(Number(a.preco)) : '—'}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right">{a.sku ? <PrecoMlEditavel sku={a.sku} valor={a.preco_ml_sncf ?? null} podeEditar={editarPreco.permitido} /> : <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell className="whitespace-nowrap">{!i.naPlanilha ? <span className="text-muted-foreground">—</span>
                : marcadas.has(kE) ? <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1">{i.pl!.estado} → <span className="font-medium">{i.alvo}</span><Button variant="ghost" size="sm" className="h-5 px-1 text-[11px]" onClick={() => alternar({ mlb: i.mlb, campo: 'STATUS', valor: i.alvo!, de: i.pl!.estado, titulo: a.titulo })}>desfazer</Button></span>
                : <span className="inline-flex items-center gap-1">{i.pl!.estado ?? '—'}{i.alvo && sincronizar.permitido && <Button variant="outline" size="sm" className="h-5 px-1.5 text-[11px]" onClick={() => alternar({ mlb: i.mlb, campo: 'STATUS', valor: i.alvo!, de: i.pl!.estado, titulo: a.titulo })}>{i.alvo === 'Inativo' ? 'Pausar' : 'Reativar'}</Button>}</span>}</TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>}
      {paginas > 1 && <div className="flex items-center justify-end gap-2 border-t px-3 py-2 text-xs">
        <span className="text-muted-foreground">Página {pagina} de {paginas} · {filtradas.length} anúncios</span>
        <Button size="sm" variant="outline" disabled={pagina <= 1} onClick={() => setNav({ mlp: pagina - 1 })}>Anterior</Button>
        <Button size="sm" variant="outline" disabled={pagina >= paginas} onClick={() => setNav({ mlp: pagina + 1 })}>Próxima</Button>
      </div>}
    </div>
  </div>;
}
