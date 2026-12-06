// Destinos › Shopee (SHOPEE-GERADOR, Flávio 06/12/2026): sobe o modelo baixado da Shopee, a edge
// shopee-anuncio-novo-gerar devolve a prévia com bloqueios e "já gerado" e, ao gerar, o mesmo modelo preenchido.
// Regras de linha vivem só na edge; aqui só se filtra e marca.
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CodProduto } from '@/components/produto/CodProduto';
import { usePermissaoAcaoOuSuperAdmin } from '@/hooks/usePermissaoAcao';
import { useEstadoTela } from '@/lib/navegacao/useEstadoTela';
import { formatBRL } from '@/lib/format-currency';
import { formatError } from '@/lib/format-error';
import { fmtDataHora } from '@/lib/data';
import { bateBusca } from '@/lib/marketplace/anunciosMl';
import { correspondeCartaoShopee, itensGeracaoShopee, selecionaveisShopee, type CartaoShopee } from '@/lib/acervo/destinosShopee';
import { EspelhoAnunciosShopee } from './EspelhoAnunciosShopee';
import { FiltroColecao, lerColecoesUrl, gravarColecoesUrl } from './BlingCardPainel';

interface Linha { sku: string; cod_cadastro: string; nome_comercial: string | null; colecao: string | null; grupo: string | null; categoria_path: string | null; titulo: string; familia: string | null; opcao: string | null; preco: number | null; preco_origem: 'shopee' | 'ml_classico' | null; estoque: number; foto_url: string | null; fotos: number; bloqueios: string[]; avisos: string[]; ja_gerado_em: string | null }
interface Previa { modelo_usado_em: string | null; aba: string; colunas: number; linhas: Linha[] }
const CARTOES: { chave: CartaoShopee; rotulo: string }[] = [{ chave: 'todos', rotulo: 'Todos' }, { chave: 'prontos', rotulo: 'Prontos' }, { chave: 'bloqueados', rotulo: 'Bloqueados' }, { chave: 'gerados', rotulo: 'Já gerados' }];

async function chamar(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('shopee-anuncio-novo-gerar', { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const corpo = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
    throw new Error(corpo?.erro ? (typeof corpo.erro === 'string' ? corpo.erro : JSON.stringify(corpo.erro)) : error.message);
  }
  if (!data?.ok) throw new Error(typeof data?.erro === 'string' ? data.erro : 'Falhou sem mensagem.');
  return data;
}
const paraBase64 = (f: File) => new Promise<string>((ok, nok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => nok(r.error); r.readAsDataURL(f); });

export function AnunciarShopee() {
  const qc = useQueryClient();
  const pode = usePermissaoAcaoOuSuperAdmin('acao.marketplace.sincronizar');
  const [nav, setNav] = useEstadoTela({ q: '', shopee_cartao: 'todos', colecao: '' }, { replaceKeys: ['q'] });
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());

  const ler = useMutation({
    mutationFn: async (f: File) => {
      const fonte = { nome: f.name, base64: await paraBase64(f) };
      return { fonte, d: await chamar({ acao: 'previa', arquivo_base64: fonte.base64, arquivo_nome: fonte.nome }) as Previa };
    },
    onSuccess: ({ fonte, d }) => { setArquivo(fonte); setPrevia(d); setMarcados(new Set()); },
    onError: e => toast.error(`Falha ao ler o modelo: ${formatError(e)}`),
  });
  const gerar = useMutation({
    mutationFn: async (itens: { sku: string }[]) => {
      if (!arquivo) throw new Error('Suba um modelo primeiro.');
      const d = await chamar({ acao: 'gerar', arquivo_base64: arquivo.base64, arquivo_nome: arquivo.nome, itens });
      const bin = atob(d.arquivo_base64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = d.arquivo_nome; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return d;
    },
    onSuccess: async d => {
      toast.success(`${d.produtos} produto(s) na planilha ${d.arquivo_nome}.${d.pausar_apos_importar?.length ? ` Pausar depois de importar: ${d.pausar_apos_importar.join(', ')}.` : ''}`);
      setPrevia(null); setArquivo(null); setMarcados(new Set());
      await qc.invalidateQueries();
    },
    onError: e => toast.error(formatError(e)),
  });

  const colecaoFiltro = useMemo(() => lerColecoesUrl(nav.colecao), [nav.colecao]);
  const todas = useMemo(() => previa?.linhas ?? [], [previa]);
  const colecoes = useMemo(() => {
    const c = new Map<string, number>();
    for (const l of todas) if (l.colecao) c.set(l.colecao, (c.get(l.colecao) ?? 0) + 1);
    return [...c.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR'));
  }, [todas]);
  const base = todas.filter(l => (!colecaoFiltro.length || colecaoFiltro.includes(l.colecao ?? '')) && bateBusca(nav.q, l.sku, l.nome_comercial, l.cod_cadastro, l.titulo));
  const linhas = base.filter(l => correspondeCartaoShopee(l, nav.shopee_cartao));
  const marcaveis = selecionaveisShopee(linhas);
  const itens = itensGeracaoShopee(todas, marcados);
  const todosMarcados = marcaveis.length > 0 && marcaveis.every(l => marcados.has(l.sku));
  const algum = marcaveis.some(l => marcados.has(l.sku));
  const alternar = (skus: string[], marcar: boolean) => setMarcados(atual => { const n = new Set(atual); for (const s of skus) { if (marcar) n.add(s); else n.delete(s); } return n; });
  const ocupado = ler.isPending || gerar.isPending;

  return <div className="space-y-3">
    <EspelhoAnunciosShopee />
    <p className="text-sm text-muted-foreground">Baixe o modelo de criação em massa na Shopee, suba aqui, marque os produtos e gere a planilha preenchida. Categoria pelo grupo, preço do ML Clássico (ou o preço da loja Shopee), estoque do Site SP e Correios ativado; campos fiscais ficam vazios.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="outline" disabled={!pode || ocupado}>
        <label className="cursor-pointer"><Upload className="mr-2 h-4 w-4" />{ler.isPending ? 'Lendo o modelo…' : arquivo ? 'Subir outro modelo' : 'Subir modelo da Shopee'}
          <input type="file" accept=".xlsx" className="hidden" disabled={!pode || ocupado} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) ler.mutate(f); }} /></label>
      </Button>
      {!pode && <span className="text-sm text-muted-foreground">Sem permissão para gerar a planilha da Shopee.</span>}
      {previa && <span className="text-xs text-muted-foreground truncate max-w-[420px]" title={arquivo?.nome}>Modelo: {arquivo?.nome} · aba {previa.aba}</span>}
    </div>
    {previa?.modelo_usado_em && <Alert variant="destructive"><AlertDescription>Este modelo já foi usado em {fmtDataHora(previa.modelo_usado_em)} — baixe um novo na Shopee para gerar.</AlertDescription></Alert>}
    {previa && <div className="rounded-lg border bg-card p-3 shadow-sm space-y-3">
      <div className="flex flex-wrap gap-2">
        {CARTOES.map(c => {
          const ativo = nav.shopee_cartao === c.chave;
          return <button key={c.chave} type="button" aria-pressed={ativo} disabled={ocupado} onClick={() => setNav({ shopee_cartao: ativo ? 'todos' : c.chave })}
            className={`rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50 ${ativo ? 'border-primary ring-1 ring-primary bg-primary/5' : 'border-border'}`}>
            <div className="text-xl font-medium tabular-nums">{base.filter(l => correspondeCartaoShopee(l, c.chave)).length}</div>
            <div className="text-[11px] text-muted-foreground">{c.rotulo}</div>
          </button>;
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-[280px]" aria-label="Buscar produtos" placeholder="Buscar por código, SKU ou nome…" value={nav.q} onChange={e => setNav({ q: e.target.value })} />
        <FiltroColecao colecoes={colecoes} selecionadas={colecaoFiltro} onChange={c => setNav({ colecao: gravarColecoesUrl(c) })} />
        <span className="text-xs text-muted-foreground">{linhas.length} produto(s) · {itens.length} selecionado(s)</span>
        <Button className="ml-auto" disabled={!pode || ocupado || !itens.length || !!previa.modelo_usado_em} onClick={() => gerar.mutate(itens)}>
          <Download className="mr-2 h-4 w-4" />{gerar.isPending ? 'Gerando…' : `Gerar com ${itens.length}`}
        </Button>
      </div>
      <Table className="text-sm">
        <TableHeader className="bg-muted"><TableRow>
          <TableHead className="w-10"><Checkbox aria-label="Selecionar todos do filtro" disabled={ocupado || !marcaveis.length} checked={todosMarcados ? true : algum ? 'indeterminate' : false} onCheckedChange={() => alternar(marcaveis.map(l => l.sku), !todosMarcados)} /></TableHead>
          <TableHead className="w-12">Foto</TableHead><TableHead>Código</TableHead><TableHead>Nome na Shopee</TableHead><TableHead>Cor</TableHead><TableHead>Coleção</TableHead><TableHead>Categoria</TableHead><TableHead className="text-right">Preço</TableHead><TableHead className="text-right">Estoque</TableHead><TableHead>Situação</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {linhas.length === 0 && <TableRow><TableCell colSpan={10} className="py-6 text-center text-muted-foreground">Nenhum produto neste filtro.</TableCell></TableRow>}
          {linhas.map(l => <TableRow key={l.sku}>
            <TableCell><Checkbox aria-label={`Selecionar ${l.cod_cadastro}`} disabled={ocupado || !!l.bloqueios.length} checked={marcados.has(l.sku)} onCheckedChange={v => alternar([l.sku], v === true)} /></TableCell>
            <TableCell>{l.foto_url ? <img src={l.foto_url} alt="" className="h-9 w-9 rounded object-cover" loading="lazy" /> : <div className="h-9 w-9 rounded bg-muted" />}</TableCell>
            <TableCell><CodProduto chave={l.sku} />{l.familia && <div className="text-[10px] text-muted-foreground">família {l.familia}</div>}</TableCell>
            <TableCell className="max-w-[280px] break-words">{l.titulo}</TableCell>
            <TableCell>{l.opcao ?? '—'}</TableCell>
            <TableCell>{l.colecao || '—'}</TableCell>
            <TableCell className="max-w-[200px]"><span className="block truncate" title={l.categoria_path ?? ''}>{l.categoria_path ?? '—'}</span></TableCell>
            <TableCell className="text-right tabular-nums">{l.preco != null ? formatBRL(l.preco) : '—'}{l.preco_origem === 'shopee' && <div className="text-[10px] text-muted-foreground">preço da loja</div>}</TableCell>
            <TableCell className="text-right tabular-nums">{l.estoque}</TableCell>
            <TableCell className="max-w-[320px]"><div className="flex flex-wrap gap-1">
              {l.bloqueios.map(b => <Badge key={b} variant="outline" className="whitespace-normal break-words border-destructive/50 bg-destructive/10 text-left text-sm font-normal text-destructive">{b}</Badge>)}
              {!l.bloqueios.length && <Badge variant="outline" className="text-sm font-normal">pronto</Badge>}
              {l.ja_gerado_em && <Badge variant="secondary" className="text-sm font-normal">gerado em {fmtDataHora(l.ja_gerado_em)}</Badge>}
              {l.avisos.map(a => <Badge key={a} variant="outline" className="whitespace-normal break-words border-warning/50 bg-warning/10 text-left text-sm font-normal">{a}</Badge>)}
            </div></TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </div>}
  </div>;
}
