// Destinos › Mercado Livre — "Anunciar em massa" (ETAPA 3 ML-PLANILHA, 29/11/2026).
// O usuário sobe o modelo baixado no ML; a edge ml-anuncio-novo-gerar lista os elegíveis por aba, com
// bloqueios, e devolve o mesmo modelo preenchido. Valores e colunas vêm das tabelas; aqui só se marca e edita.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, ChevronRight, Download, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { CodProduto } from '@/components/produto/CodProduto';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from '@/components/ui/alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { usePermissaoAcaoOuSuperAdmin } from '@/hooks/usePermissaoAcao';
import { formatBRL } from '@/lib/format-currency';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { BarraEtapas } from './BarraEtapas';
import { TIPOS_BLOQUEIO_ML, resumoBloqueiosMl, correspondeFiltroMl, ondeCorrigirMl, categoriasDoModeloMl, csvBloqueadosMl, type FiltroBloqueioMl } from '@/lib/marketplace/mlBloqueioTipo';
import { itensGeracaoMl, recortarSelecaoMl } from '@/lib/acervo/destinosMl';
import { TITULO_MAX_ML, tamanhoTitulo, bloqueiosDaLinha, motivoBloqueioAnuncioNovo, chaveFamilia, familiasPorTitulo, coresAnunciadasFora, variacoesPorFamilia, type FonteVariacao } from '@/lib/marketplace/mlAnuncioNovo';

interface Tipo { slug: string; texto: string }
interface LinhaPrevia { sku: string; cod_cadastro: string; nome_comercial: string | null; nome_operacional: string | null; categoria_path: string; aba: string; titulo: string; titulo_origem: string; titulo_sem_cor: string; titulo_familia_base: string; titulo_familia_origem: string; titulo_familia_aviso: string | null; aviso_cor?: string | null; cor_nome: string | null; estampa: string | null; cor_ajustada: string | null; variacao_fonte: FonteVariacao; cor_variacao: string | null; foto_url: string | null; foto_origem: 'variante' | 'produto' | null; descricao: string; fotos: number; pausar_apos_importar?: boolean; precos: Record<string, number | null>; bloqueios: string[] }
interface Previa { modo_reset: boolean; elegiveis_normal: number; modelo_usado_em: string | null; tipos: Tipo[]; abas: { nome: string; categoria: string }[]; linhas: LinhaPrevia[]; sem_aba?: { categoria_path: string; qtd: number }[]; anunciadas: { sku: string; aba: string; categoria_path: string; titulo: string; titulo_anuncio: string | null; cor_variacao: string | null; precos: Record<string, number | null> }[] }

async function chamar(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('ml-anuncio-novo-gerar', { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const corpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
    throw new Error(corpo?.erro ? (typeof corpo.erro === 'string' ? corpo.erro : JSON.stringify(corpo.erro)) : error.message);
  }
  if (!data?.ok) throw new Error(typeof data?.erro === 'string' ? data.erro : 'Falhou sem mensagem.');
  return data;
}
const paraBase64 = (f: File) => new Promise<string>((ok, nok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => nok(r.error); r.readAsDataURL(f); });

const SEM_SELECAO: readonly string[] = [];
export function AnunciarEmMassaMl({ selecionados = SEM_SELECAO, onOcupadoChange }: { selecionados?: readonly string[]; onOcupadoChange?: (ocupado: boolean) => void }) {
  const qc = useQueryClient();
  const pode = usePermissaoAcaoOuSuperAdmin('acao.marketplace.sincronizar');
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [agrupar, setAgrupar] = useState(true);
  const [reset, setReset] = useState(false);
  const [confirmarReset, setConfirmarReset] = useState(false);
  const [titulosFamilia, setTitulosFamilia] = useState<Record<string, string>>({});
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set());
  const [tipoSel, setTipoSel] = useState('todos');
  const [filtro, setFiltro] = useState<FiltroBloqueioMl>('todos');
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [etapa, setEtapa] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [edicoes, setEdicoes] = useState<Record<string, { titulo?: string; descricao?: string }>>({});
  const ultimas = useQuery({
    queryKey: ['ml-anuncio-novo-geracao'],
    queryFn: async () => {
      const { data, error } = await supabase.from('ml_anuncio_novo_geracao').select('id,gerado_em,arquivo_nome,anunciado_em,itens').order('gerado_em', { ascending: false }).limit(3);
      if (error) throw error;
      return data ?? [];
    },
  });

  const ler = useMutation({
    mutationFn: async ({ f, arq, modo }: { f?: File; arq?: { nome: string; base64: string }; modo: boolean }) => {
      setErro(null); setEtapa('Enviando arquivo…');
      const fonte = f ? { nome: f.name, base64: await paraBase64(f) } : arq;
      if (!fonte) throw new Error('Suba um modelo primeiro.');
      setEtapa('Lendo as abas do modelo…');
      const d = await chamar({ acao: 'previa', ignorar_anuncios_existentes: modo, arquivo_base64: fonte.base64, arquivo_nome: fonte.nome }) as Previa;
      setEtapa(`Montando a prévia (${d.linhas?.length ?? 0} produtos)…`);
      return { arq: fonte, d, modo };
    },
    onSuccess: ({ arq, d, modo }) => { setEtapa(null); setReset(modo); setArquivo(arq); setPrevia(d); setMarcados(new Set()); setEdicoes({}); setTitulosFamilia({}); setExpandidas(new Set()); },
    onError: e => { setEtapa(null); setErro(`Falha ao ler o modelo: ${formatError(e)}`); toast.error(formatError(e)); },
  });
  const tiposEscolhidos = useMemo(() => (previa?.tipos ?? []).filter(t => tipoSel === 'todos' || t.slug === tipoSel), [previa, tipoSel]);
  const linhas = useMemo(() => {
    const comTitulos = (previa?.linhas ?? []).map(l => {
    const familia = chaveFamilia({ ...l, titulo: l.titulo_familia_base });
    const titulo = agrupar ? titulosFamilia[familia] ?? l.titulo_sem_cor : edicoes[l.sku]?.titulo ?? l.titulo;
    const editado = agrupar ? titulosFamilia[familia] !== undefined : edicoes[l.sku]?.titulo !== undefined;
    return { ...l, familia, origemAtual: editado ? 'editado' : agrupar ? l.titulo_familia_origem : l.titulo_origem, tituloAtual: titulo, descricaoAtual: edicoes[l.sku]?.descricao ?? l.descricao, motivos: bloqueiosDaLinha(l.bloqueios.filter(b => agrupar || !b.startsWith('nomes comerciais diferentes')), titulo, tiposEscolhidos, l.precos, editado) };
    });
    const variacoes = variacoesPorFamilia(comTitulos.map(l => ({ ...l, titulo: l.tituloAtual })), agrupar);
    return comTitulos.map(l => ({ ...l, cor_variacao: variacoes.get(l.sku)?.valor ?? null, variacao_fonte: variacoes.get(l.sku)?.fonte ?? 'cor_nome' }));
  }, [previa, edicoes, tiposEscolhidos, agrupar, titulosFamilia]);
  const familias = useMemo(() => familiasPorTitulo(linhas.map(l => ({ ...l, titulo: l.titulo_familia_base }))).map(f => ({ ...f, titulo: f.cores[0]?.tituloAtual ?? f.titulo })), [linhas]);
  const motivosFamilia = new Map(familiasPorTitulo(linhas.map(l => ({ ...l, titulo: l.tituloAtual }))).flatMap(f => f.cores.map(l => [l.sku, f.bloqueios] as const)));
  const visiveis = recortarSelecaoMl(linhas.map(l => ({ ...l, motivos: [...l.motivos, ...(agrupar ? motivosFamilia.get(l.sku) ?? [] : [])] })), selecionados);
  const familiasVisiveis = familias.map(f => ({ ...f, cores: recortarSelecaoMl(f.cores, selecionados) })).filter(f => f.cores.length);
  const resumo = resumoBloqueiosMl(visiveis);
  const filtradas = visiveis.filter(l => correspondeFiltroMl(l.motivos, filtro));
  const skusFiltro = new Set(filtradas.map(l => l.sku));
  const bloqueadasFiltro = filtradas.filter(l => l.motivos.length);
  const categoriasModelo = previa ? categoriasDoModeloMl(previa.abas, previa.linhas, previa.sem_aba ?? []) : null;
  const exportarTitulos = () => {
    const url = URL.createObjectURL(new Blob([csvBloqueadosMl(bloqueadasFiltro.map(l => ({ ...l, titulo: l.tituloAtual })))], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'ml_bloqueados.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const chipsMotivo = (motivos: string[]) => <div className="flex flex-wrap gap-1">{motivos.map(m => <Tooltip key={m}><TooltipTrigger asChild><Badge variant="outline" tabIndex={0} className="whitespace-normal break-words border-destructive/50 bg-destructive/10 text-left text-sm font-normal text-destructive">{m}</Badge></TooltipTrigger><TooltipContent>Onde corrigir: {ondeCorrigirMl(m)}</TooltipContent></Tooltip>)}</div>;
  const liberadas = visiveis.filter(l => !l.motivos.length);
  const coresDivergentes = linhas.filter(l => !!l.aviso_cor).length;
  const marcadasLinhas = itensGeracaoMl(visiveis, marcados, selecionados);
  const chaveSelecao = JSON.stringify(selecionados);
  // A seleção da fila pré-marca só liberados, preservando bloqueios e cálculo da família completa.
  useEffect(() => {
    if (selecionados.length) setMarcados(new Set(liberadas.map(l => l.sku)));
    else setMarcados(new Set());
  }, [chaveSelecao, previa]);
  const motivo = motivoBloqueioAnuncioNovo({ temModelo: !!previa, modeloUsado: !!previa?.modelo_usado_em, marcados: marcadasLinhas.length, marcadosBloqueados: marcadasLinhas.filter(l => l.motivos.length).length });

  const gerar = useMutation({
    mutationFn: async () => {
      setErro(null); setEtapa('Gerando…');
      if (!arquivo) throw new Error('Suba um modelo primeiro.');
      const d = await chamar({ acao: 'gerar', agrupar_por_cor: agrupar, ignorar_anuncios_existentes: reset, arquivo_base64: arquivo.base64, arquivo_nome: arquivo.nome, tipos: tiposEscolhidos.map(t => t.slug),
        itens: marcadasLinhas.map(l => ({ sku: l.sku, titulo: l.tituloAtual, descricao: l.descricaoAtual })) });
      setEtapa('Baixando…');
      const bin = atob(d.arquivo_base64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = d.arquivo_nome; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return d;
    },
    onSuccess: async d => {
      setEtapa(null);
      toast.success(`${d.anuncios} anúncio(s) na planilha ${d.arquivo_nome}. Suba no ML em Anunciar em massa.`);
      if (d.pausar_apos_importar?.length) toast.warning(`Em trânsito — pause no ML após importar: ${d.pausar_apos_importar.join(', ')}`, { duration: 20000 });
      setPrevia(p => p && { ...p, modelo_usado_em: new Date().toISOString() });
      await qc.invalidateQueries({ queryKey: ['ml-anuncio-novo-geracao'] });
    },
    onError: e => { setEtapa(null); setErro(`Falha ao gerar a planilha: ${formatError(e)}`); toast.error(formatError(e)); },
  });
  const ocupado = ler.isPending || gerar.isPending;
  useEffect(() => { onOcupadoChange?.(ocupado); }, [ocupado, onOcupadoChange]);
  const mudarReset = (modo: boolean) => {
    if (arquivo) ler.mutate({ arq: arquivo, modo });
    else setReset(modo);
  };

  const alternar = (skus: string[], marcar: boolean) => setMarcados(m => { const n = new Set(m); for (const sku of skus) { if (marcar) n.add(sku); else n.delete(sku); } return n; });
  const linhaCor = (l: typeof visiveis[number]) => <TableRow key={l.sku}>
    <TableCell><Checkbox aria-label={`Marcar ${l.sku}`} disabled={ocupado || !!l.motivos.length} checked={marcados.has(l.sku)} onCheckedChange={v => alternar([l.sku], v === true)} /></TableCell>
    <TableCell><CodProduto variant="completo" chave={l.sku} /><div className="mt-1 flex items-center gap-2">{agrupar && l.foto_url && <img src={l.foto_url} alt={l.cor_variacao ?? ''} className="h-10 w-10 shrink-0 rounded object-contain" />}<span className="break-words">{l.cor_variacao || '—'}</span></div></TableCell>
    <TableCell className="break-words" title={l.categoria_path}>{l.categoria_path.split(' > ').pop()}</TableCell>
    <TableCell><Badge variant="outline" className="mb-1 font-normal">{l.origemAtual}</Badge>{agrupar ? <span className="block text-muted-foreground">{l.tituloAtual}</span> : <><Input aria-label={`Título de ${l.sku}`} disabled={ocupado} className="h-7 text-sm" value={l.tituloAtual} onChange={e => setEdicoes(x => ({ ...x, [l.sku]: { ...x[l.sku], titulo: e.target.value } }))} /><div className={cn('text-right text-sm', tamanhoTitulo(l.tituloAtual) > TITULO_MAX_ML ? 'text-destructive' : 'text-muted-foreground')}>{tamanhoTitulo(l.tituloAtual)}/{TITULO_MAX_ML}</div></>}{l.aviso_cor && <Badge variant="outline" className="mt-1 max-w-full whitespace-normal break-words border-warning/50 text-left font-normal text-warning-strong"><AlertTriangle className="mr-1 h-3 w-3 shrink-0" />{l.aviso_cor}</Badge>}</TableCell>
    <TableCell><Popover><PopoverTrigger asChild><Button size="sm" variant="ghost" className="h-6 px-2 text-sm">Editar</Button></PopoverTrigger><PopoverContent className="w-80 max-w-[90vw]"><Textarea aria-label={`Descrição de ${l.sku}`} disabled={ocupado} rows={8} value={l.descricaoAtual} onChange={e => setEdicoes(x => ({ ...x, [l.sku]: { ...x[l.sku], descricao: e.target.value } }))} /></PopoverContent></Popover></TableCell>
    {tiposEscolhidos.map(t => <TableCell key={t.slug} className="text-right tabular-nums"><span className="block text-muted-foreground sm:hidden">{t.texto}</span>{l.precos[t.slug] != null ? formatBRL(Number(l.precos[t.slug])) : '—'}</TableCell>)}
    <TableCell className="text-right">{l.fotos}{l.foto_origem === 'produto' && <Badge variant="outline" className="mt-1 whitespace-normal font-normal text-muted-foreground">foto do produto</Badge>}{l.pausar_apos_importar && <Badge variant="outline" className="mt-1 whitespace-normal border-warning/50 font-normal text-warning-strong">pausar após importar</Badge>}</TableCell><TableCell className="break-words">{l.motivos.length ? chipsMotivo(l.motivos) : <Badge variant="outline" className="border-success/50 font-normal text-success-strong">ok</Badge>}</TableCell>
  </TableRow>;
  if (!pode.permitido) return null;
  const todosMarcados = liberadas.length > 0 && liberadas.every(l => marcados.has(l.sku));
  return <TooltipProvider delayDuration={150}><section className="space-y-3 rounded-lg border bg-card p-3 text-card-foreground shadow-sm" aria-label="Anunciar em massa">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">Anunciar em massa</span>
      <span className="text-sm text-muted-foreground">Baixe no ML o modelo "Anunciar em massa" com as categorias e suba aqui.</span>
      {selecionados.length > 0 && <span className="text-sm font-medium">Recorte: {selecionados.length} selecionado(s)</span>}
      <label className="ml-auto inline-flex">
        <input type="file" accept=".xlsx" className="sr-only" aria-label="Subir modelo do Mercado Livre" disabled={ocupado}
          onChange={e => { const f = e.target.files?.[0]; if (f) ler.mutate({ f, modo: reset }); e.target.value = ''; }} />
        <span className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm', ocupado && 'pointer-events-none opacity-60')}><Upload className="h-4 w-4" />{ler.isPending ? 'Lendo modelo…' : 'Subir modelo do ML'}</span>
      </label>
    </div>
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <label className="flex items-center gap-2"><Switch aria-label="Agrupar por cor" checked={agrupar} disabled={ocupado} onCheckedChange={v => { setAgrupar(v); setMarcados(new Set()); }} />Agrupar por cor</label>
      <label className="flex items-center gap-2"><Switch aria-label="Ignorar anúncios existentes (reset)" checked={reset} disabled={ocupado} onCheckedChange={v => { if (v) setConfirmarReset(true); else mudarReset(false); }} />Ignorar anúncios existentes (reset)</label>
    </div>
    <AlertDialog open={confirmarReset} onOpenChange={setConfirmarReset}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Ignorar anúncios existentes (reset)?</AlertDialogTitle><AlertDialogDescription>Use só se você apagou os anúncios no Mercado Livre. O SNCF vai oferecer todos os produtos ativos com categoria, mesmo os que o Bling ainda mostra com anúncio.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><Button onClick={() => { setConfirmarReset(false); mudarReset(true); }}>Confirmar modo reset</Button></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <BarraEtapas etapa={etapa} erro={erro} />
    {ultimas.data?.[0] && <div className="text-sm text-muted-foreground">Última geração: {fmtDataHora(ultimas.data[0].gerado_em)} · {ultimas.data[0].arquivo_nome} · {ultimas.data[0].anunciado_em ? `anunciado em ${fmtDataHora(ultimas.data[0].anunciado_em)}` : 'aguardando o anúncio aparecer no espelho do Bling'}</div>}
    {previa && <>
      {previa.modelo_usado_em && <Alert><AlertDescription>Este modelo já foi usado em {fmtDataHora(previa.modelo_usado_em)} — baixe um novo no ML e suba de novo.</AlertDescription></Alert>}
      <div className="text-sm text-muted-foreground">Modelo: {arquivo?.nome} · abas: {previa.abas.map(a => a.nome).join(', ')}</div>
      <div className="flex flex-wrap gap-2" aria-label="Resumo do anúncio em massa">
        {([['todos', 'Elegíveis', resumo.elegiveis, null], ['prontos', 'Prontos', resumo.prontos, null], ['bloqueados', 'Bloqueados', resumo.bloqueados, null],
          ...TIPOS_BLOQUEIO_ML.filter(t => resumo.porTipo[t.tipo] > 0).map(t => [t.tipo, t.rotulo, resumo.porTipo[t.tipo], t.onde] as const)] as const).map(([chave, rotulo, n, onde]) => {
          const ativo = filtro === chave && chave !== 'todos';
          return <button key={chave} type="button" aria-pressed={ativo} disabled={ocupado} onClick={() => setFiltro(ativo || chave === 'todos' ? 'todos' : chave as FiltroBloqueioMl)}
            className={cn('max-w-xs rounded-md border bg-card px-3 py-2 text-left transition-colors hover:bg-muted/50', ativo ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border', onde && 'border-destructive/40')}>
            <div className="text-xl font-medium tabular-nums">{n}</div>
            <div className="text-sm text-muted-foreground">{rotulo}</div>
            {onde && <div className="mt-1 text-sm text-foreground">Onde corrigir: {onde}</div>}
            {chave === 'atributo' && <div className="mt-1 text-sm text-muted-foreground">{resumo.atributos.map(a => `${a.nome} (${a.qtd})`).join(' · ')}</div>}
            {chave === 'outros' && <div className="mt-1 text-sm text-muted-foreground">{resumo.outros.map(o => `${o.texto} (${o.qtd})`).join(' · ')}</div>}
          </button>;
        })}
      </div>
      {categoriasModelo && (categoriasModelo.faltam.length > 0 || categoriasModelo.abasVazias.length > 0) && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Categorias do modelo:</span>
        {categoriasModelo.faltam.map(c => <Badge key={c.categoria_path} variant="outline" className="whitespace-normal border-warning/50 bg-warning/10 text-sm font-normal text-warning-strong"><AlertTriangle className="mr-1 h-3 w-3 shrink-0" />Faltam no modelo: {c.categoria_path} ({c.qtd} {c.qtd === 1 ? 'produto' : 'produtos'})</Badge>)}
        {categoriasModelo.abasVazias.length > 0 && <Badge variant="outline" className="whitespace-normal text-sm font-normal text-muted-foreground">Abas sem produto (pode apagar no próximo download): {categoriasModelo.abasVazias.map(a => a.nome).join(', ')}</Badge>}
      </div>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Select disabled={ocupado} value={tipoSel} onValueChange={setTipoSel}>
          <SelectTrigger className="h-8 w-[200px]" aria-label="Tipo de anúncio"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">{previa.tipos.map(t => t.texto).join(' e ')}</SelectItem>
            {previa.tipos.map(t => <SelectItem key={t.slug} value={t.slug}>Só {t.texto}</SelectItem>)}
          </SelectContent>
        </Select>
        <span>{marcadasLinhas.length} marcados{previa.modo_reset && !selecionados.length && ` · modo reset: ${linhas.length - previa.elegiveis_normal} a mais que a lista normal`}</span>
        {coresDivergentes > 0 && <Badge variant="outline" className="whitespace-normal border-warning/50 font-normal text-warning-strong"><AlertTriangle className="mr-1 h-3 w-3 shrink-0" />{coresDivergentes} produtos com cor divergente</Badge>}
        <Button variant="outline" size="sm" disabled={ocupado || !bloqueadasFiltro.length} onClick={exportarTitulos}><Download className="h-4 w-4" />Exportar lista</Button>
        <Tooltip><TooltipTrigger asChild><span tabIndex={motivo ? 0 : -1} className="ml-auto">
          <Button size="sm" disabled={!!motivo || ocupado} onClick={() => gerar.mutate()}><Download className="h-4 w-4" />{gerar.isPending ? 'Gerando…' : `Gerar com ${marcadasLinhas.length} (${marcadasLinhas.length * tiposEscolhidos.length} anúncios)`}</Button>
        </span></TooltipTrigger>{motivo && <TooltipContent>{motivo}</TooltipContent>}</Tooltip>
      </div>
      <div className="max-h-[60vh] overflow-y-auto rounded-md border bg-background/60">
        <Table className="block w-full table-fixed text-sm sm:table [&_td]:min-w-0 [&_td]:break-words [&_td]:max-sm:block [&_td]:max-sm:p-2 [&_tr]:max-sm:grid [&_tr]:max-sm:grid-cols-2">
          <TableHeader className="sticky top-0 z-10 hidden bg-muted sm:table-header-group"><TableRow>
            <TableHead className="w-10"><Checkbox aria-label="Selecionar todos os liberados" disabled={ocupado || !liberadas.length} checked={todosMarcados}
              onCheckedChange={() => setMarcados(todosMarcados ? new Set() : new Set(liberadas.map(l => l.sku)))} /></TableHead>
            <TableHead>Código · Cor</TableHead><TableHead>Categoria</TableHead><TableHead>Título</TableHead><TableHead>Descrição</TableHead>
            {tiposEscolhidos.map(t => <TableHead key={t.slug} className="text-right">{t.texto}</TableHead>)}
            <TableHead className="text-right">Fotos</TableHead><TableHead>Status</TableHead>
          </TableRow></TableHeader>
          <TableBody className="block sm:table-row-group">
            {visiveis.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-muted-foreground">Nenhum produto elegível para as categorias deste modelo.</TableCell></TableRow>}
            {agrupar ? familiasVisiveis.filter(f => f.cores.some(c => skusFiltro.has(c.sku))).map(f => {
              const cores = f.cores.map(c => (filtro === 'todos' ? visiveis : filtradas).find(l => l.sku === c.sku)).filter((l): l is typeof visiveis[number] => !!l);
              const motivos = [...new Set(cores.flatMap(l => l.motivos))];
              const selecionadas = cores.filter(l => marcados.has(l.sku)).length;
              const aberto = expandidas.has(f.id);
              const primeira = cores[0];
              if (!primeira) return null;
              const fora = coresAnunciadasFora({ ...primeira, titulo: primeira.titulo_familia_base }, previa.anunciadas ?? []);
              return <Fragment key={f.id}><TableRow className="bg-muted/40">
                <TableCell><Checkbox aria-label={`Marcar família ${f.titulo}`} disabled={ocupado || !!motivos.length} checked={selecionadas === cores.length ? true : selecionadas ? 'indeterminate' : false} onCheckedChange={v => alternar(cores.map(l => l.sku), v === true)} /></TableCell>
                <TableCell><Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`${aberto ? 'Recolher' : 'Expandir'} ${f.titulo}`} aria-expanded={aberto} onClick={() => setExpandidas(x => { const n = new Set(x); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })}>{aberto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</Button><span>{cores.length} {cores.length === 1 ? 'cor' : 'cores'}</span></TableCell>
                <TableCell colSpan={3} className="col-span-2"><div className="mb-1 flex flex-wrap items-center gap-2 text-muted-foreground"><span>{primeira.categoria_path.split(' > ').pop()}</span><Badge variant="outline" className="font-normal">{primeira.origemAtual}</Badge>{primeira.variacao_fonte !== 'cor_nome' && <Badge variant="outline" className="whitespace-normal font-normal">{primeira.variacao_fonte === 'estampa' ? 'variação por estampa' : primeira.variacao_fonte === 'cor' ? 'por cor' : 'por cor + estampa'}</Badge>}</div><Input aria-label={`Título da família ${primeira.titulo_sem_cor}`} className="h-8 text-sm" disabled={ocupado} value={f.titulo} onChange={e => setTitulosFamilia(x => ({ ...x, [primeira.familia]: e.target.value }))} /><div className={cn('text-right text-sm', tamanhoTitulo(f.titulo) > TITULO_MAX_ML ? 'text-destructive' : 'text-muted-foreground')}>{tamanhoTitulo(f.titulo)}/{TITULO_MAX_ML}</div>{primeira.titulo_familia_aviso && <div className="text-warning-strong">{primeira.titulo_familia_aviso}</div>}{cores.filter(l => !!l.aviso_cor).map(l => <Badge key={l.sku} variant="outline" className="mt-1 max-w-full whitespace-normal break-words border-warning/50 text-left font-normal text-warning-strong"><AlertTriangle className="mr-1 h-3 w-3 shrink-0" />{l.cod_cadastro}: {l.aviso_cor}</Badge>)}</TableCell>
                {tiposEscolhidos.map(t => { const ps = cores.flatMap(l => l.precos[t.slug] != null ? [Number(l.precos[t.slug])] : []); const min = Math.min(...ps), max = Math.max(...ps); return <TableCell key={t.slug} className="text-right tabular-nums"><span className="block text-muted-foreground sm:hidden">{t.texto}</span>{ps.length ? min === max ? formatBRL(min) : `${formatBRL(min)} – ${formatBRL(max)}` : '—'}</TableCell>; })}
                <TableCell className="text-right">{cores.reduce((n, l) => n + l.fotos, 0)}{cores.some(l => l.foto_origem === 'produto') && <Badge variant="outline" className="mt-1 whitespace-normal font-normal text-muted-foreground">foto do produto</Badge>}</TableCell>
                <TableCell className="break-words">{motivos.length ? chipsMotivo(motivos) : <Badge variant="outline" className="border-success/50 text-success-strong">ok</Badge>}{f.precoDiferente && <div className="text-warning-strong">Cores com preços diferentes</div>}{fora > 0 && <div className="text-warning-strong">{fora} cores desta família já estão anunciadas fora do grupo</div>}</TableCell>
              </TableRow>{aberto && cores.map(linhaCor)}</Fragment>;
            }) : (filtro === 'bloqueados' ? [...filtradas].sort((a, b) => Number(!a.motivos.length) - Number(!b.motivos.length)) : filtradas).map(linhaCor)}
          </TableBody>
        </Table>
      </div>
    </>}
  </section></TooltipProvider>;
}
