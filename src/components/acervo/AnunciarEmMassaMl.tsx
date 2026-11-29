// Destinos › Mercado Livre — "Anunciar em massa" (ETAPA 3 ML-PLANILHA, 29/11/2026).
// O usuário sobe o modelo baixado no ML; a edge ml-anuncio-novo-gerar lista os elegíveis por aba, com
// bloqueios, e devolve o mesmo modelo preenchido. Valores e colunas vêm das tabelas; aqui só se marca e edita.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { TITULO_MAX_ML, bloqueiosDaLinha, motivoBloqueioAnuncioNovo } from '@/lib/marketplace/mlAnuncioNovo';

interface Tipo { slug: string; texto: string }
interface LinhaPrevia { sku: string; cod_cadastro: string; nome_comercial: string | null; categoria_path: string; aba: string; titulo: string; descricao: string; fotos: number; precos: Record<string, number | null>; bloqueios: string[] }
interface Previa { modelo_usado_em: string | null; tipos: Tipo[]; abas: { nome: string; categoria: string }[]; linhas: LinhaPrevia[] }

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

export function AnunciarEmMassaMl() {
  const qc = useQueryClient();
  const pode = usePermissaoAcaoOuSuperAdmin('acao.marketplace.sincronizar');
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [tipoSel, setTipoSel] = useState('todos');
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
    mutationFn: async (f: File) => {
      setErro(null); setEtapa('Enviando arquivo…');
      const base64 = await paraBase64(f);
      setEtapa('Lendo as abas do modelo…');
      const d = await chamar({ acao: 'previa', arquivo_base64: base64, arquivo_nome: f.name }) as Previa;
      setEtapa(`Montando a prévia (${d.linhas?.length ?? 0} produtos)…`);
      return { arq: { nome: f.name, base64 }, d: d as Previa };
    },
    onSuccess: ({ arq, d }) => { setEtapa(null); setArquivo(arq); setPrevia(d); setMarcados(new Set()); setEdicoes({}); },
    onError: e => { setEtapa(null); setErro(`Falha ao ler o modelo: ${formatError(e)}`); toast.error(formatError(e)); },
  });
  const tiposEscolhidos = useMemo(() => (previa?.tipos ?? []).filter(t => tipoSel === 'todos' || t.slug === tipoSel), [previa, tipoSel]);
  const linhas = useMemo(() => (previa?.linhas ?? []).map(l => {
    const titulo = edicoes[l.sku]?.titulo ?? l.titulo;
    return { ...l, tituloAtual: titulo, descricaoAtual: edicoes[l.sku]?.descricao ?? l.descricao, motivos: bloqueiosDaLinha(l.bloqueios, titulo, tiposEscolhidos, l.precos) };
  }), [previa, edicoes, tiposEscolhidos]);
  const liberadas = linhas.filter(l => !l.motivos.length);
  const marcadasLinhas = linhas.filter(l => marcados.has(l.sku));
  const motivo = motivoBloqueioAnuncioNovo({ temModelo: !!previa, modeloUsado: !!previa?.modelo_usado_em, marcados: marcadasLinhas.length, marcadosBloqueados: marcadasLinhas.filter(l => l.motivos.length).length });

  const gerar = useMutation({
    mutationFn: async () => {
      setErro(null); setEtapa('Gerando…');
      const d = await chamar({ acao: 'gerar', arquivo_base64: arquivo!.base64, arquivo_nome: arquivo!.nome, tipos: tiposEscolhidos.map(t => t.slug),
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
      setPrevia(p => p && { ...p, modelo_usado_em: new Date().toISOString() });
      await qc.invalidateQueries({ queryKey: ['ml-anuncio-novo-geracao'] });
    },
    onError: e => { setEtapa(null); setErro(`Falha ao gerar a planilha: ${formatError(e)}`); toast.error(formatError(e)); },
  });
  const ocupado = ler.isPending || gerar.isPending;

  if (!pode.permitido) return null;
  const todosMarcados = liberadas.length > 0 && liberadas.every(l => marcados.has(l.sku));
  return <TooltipProvider delayDuration={150}><section className="space-y-3 rounded-lg border bg-card p-3 text-card-foreground shadow-sm" aria-label="Anunciar em massa">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">Anunciar em massa</span>
      <span className="text-xs text-muted-foreground">Baixe no ML o modelo "Anunciar em massa" com as categorias e suba aqui.</span>
      <label className="ml-auto inline-flex">
        <input type="file" accept=".xlsx" className="sr-only" aria-label="Subir modelo do Mercado Livre" disabled={ocupado}
          onChange={e => { const f = e.target.files?.[0]; if (f) ler.mutate(f); e.target.value = ''; }} />
        <span className={cn('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm', ocupado && 'pointer-events-none opacity-60')}><Upload className="h-4 w-4" />{ler.isPending ? 'Lendo modelo…' : 'Subir modelo do ML'}</span>
      </label>
    </div>
    <BarraEtapas etapa={etapa} erro={erro} />
    {ultimas.data?.[0] && <div className="text-xs text-muted-foreground">Última geração: {fmtDataHora(ultimas.data[0].gerado_em)} · {ultimas.data[0].arquivo_nome} · {ultimas.data[0].anunciado_em ? `anunciado em ${fmtDataHora(ultimas.data[0].anunciado_em)}` : 'aguardando o anúncio aparecer no espelho do Bling'}</div>}
    {previa && <>
      {previa.modelo_usado_em && <Alert><AlertDescription>Este modelo já foi usado em {fmtDataHora(previa.modelo_usado_em)} — baixe um novo no ML e suba de novo.</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>{arquivo?.nome} · abas: {previa.abas.map(a => a.nome).join(', ')}</span>
        <Select value={tipoSel} onValueChange={setTipoSel}>
          <SelectTrigger className="h-8 w-[200px]" aria-label="Tipo de anúncio"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">{previa.tipos.map(t => t.texto).join(' e ')}</SelectItem>
            {previa.tipos.map(t => <SelectItem key={t.slug} value={t.slug}>Só {t.texto}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">{linhas.length} elegíveis · {liberadas.length} ok · {linhas.length - liberadas.length} bloqueados · {marcados.size} marcados</span>
        <Tooltip><TooltipTrigger asChild><span tabIndex={motivo ? 0 : -1} className="ml-auto">
          <Button size="sm" disabled={!!motivo || ocupado} onClick={() => gerar.mutate()}><Download className="h-4 w-4" />{gerar.isPending ? 'Gerando…' : `Gerar planilha (${marcadasLinhas.length * tiposEscolhidos.length} anúncios)`}</Button>
        </span></TooltipTrigger>{motivo && <TooltipContent>{motivo}</TooltipContent>}</Tooltip>
      </div>
      <div className="max-h-[60vh] overflow-y-auto rounded-md border bg-background/60">
        <Table className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>
            <TableHead className="w-10"><Checkbox aria-label="Selecionar todos os liberados" disabled={!liberadas.length} checked={todosMarcados}
              onCheckedChange={() => setMarcados(todosMarcados ? new Set() : new Set(liberadas.map(l => l.sku)))} /></TableHead>
            <TableHead>Código · SKU</TableHead><TableHead>Categoria</TableHead><TableHead>Título</TableHead><TableHead>Descrição</TableHead>
            {tiposEscolhidos.map(t => <TableHead key={t.slug} className="text-right">{t.texto}</TableHead>)}
            <TableHead className="text-right">Fotos</TableHead><TableHead>Status</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {linhas.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-muted-foreground">Nenhum produto elegível para as categorias deste modelo.</TableCell></TableRow>}
            {linhas.map(l => <TableRow key={l.sku}>
              <TableCell><Checkbox aria-label={`Marcar ${l.sku}`} disabled={!!l.motivos.length} checked={marcados.has(l.sku)}
                onCheckedChange={() => setMarcados(m => { const n = new Set(m); if (n.has(l.sku)) n.delete(l.sku); else n.add(l.sku); return n; })} /></TableCell>
              <TableCell className="font-mono">{l.cod_cadastro}<div className="text-[11px] text-muted-foreground">{l.sku}</div></TableCell>
              <TableCell className="max-w-[180px] truncate" title={l.categoria_path}>{l.categoria_path.split(' > ').pop()}</TableCell>
              <TableCell className="min-w-[220px]">
                <Input aria-label={`Título de ${l.sku}`} className="h-7 text-xs" value={l.tituloAtual} onChange={e => setEdicoes(x => ({ ...x, [l.sku]: { ...x[l.sku], titulo: e.target.value } }))} />
                <div className={cn('text-right text-[11px]', l.tituloAtual.length > TITULO_MAX_ML ? 'text-destructive' : 'text-muted-foreground')}>{l.tituloAtual.length}/{TITULO_MAX_ML}</div>
              </TableCell>
              <TableCell><Popover><PopoverTrigger asChild><Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]">Editar</Button></PopoverTrigger>
                <PopoverContent className="w-96"><Textarea aria-label={`Descrição de ${l.sku}`} rows={8} value={l.descricaoAtual} onChange={e => setEdicoes(x => ({ ...x, [l.sku]: { ...x[l.sku], descricao: e.target.value } }))} /></PopoverContent></Popover></TableCell>
              {tiposEscolhidos.map(t => <TableCell key={t.slug} className="text-right tabular-nums">{l.precos[t.slug] != null ? formatBRL(Number(l.precos[t.slug])) : '—'}</TableCell>)}
              <TableCell className="text-right tabular-nums">{l.fotos}</TableCell>
              <TableCell className="max-w-[280px]">{l.motivos.length ? <span className="text-destructive">bloqueado: {l.motivos.join('; ')}</span> : <Badge variant="outline" className="border-success/50 font-normal text-success-strong">ok</Badge>}</TableCell>
            </TableRow>)}
          </TableBody>
        </Table>
      </div>
    </>}
  </section></TooltipProvider>;
}
