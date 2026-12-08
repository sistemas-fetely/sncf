import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { BotaoGuardado } from '@/components/acesso/BotaoGuardado';
import { CodProduto } from '@/components/produto/CodProduto';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatError } from '@/lib/format-error';

export type CardDuplicadoLinha = {
  cod_cadastro: string;
  sku: string;
  nome_comercial: string | null;
  fase: string | null;
  colecao: string | null;
  bling_n_cards: number | null;
};

type CardResumo = { bling_id: string; codigo: string | null; nome: string | null };
type DocumentoRef = { origem: 'SNCF' | 'Bling'; tipo: 'Pedido' | 'NF'; rotulo: string };
type CardResultado = CardResumo & {
  saldo: number | null;
  situacao: string | null;
  pode: boolean;
  resultado: 'inativaria' | 'inativado' | 'bloqueado' | 'ja_inativo' | 'fora_da_confirmacao' | 'erro';
  motivos: string[];
  documentos: DocumentoRef[];
};
type ItemResultado = {
  cod_cadastro: string;
  sku: string;
  nome_comercial: string | null;
  oficial: CardResumo | null;
  duplicados: CardResultado[];
  motivo?: string;
};
type Resposta = {
  ok: boolean;
  erro?: string;
  dry_run: boolean;
  resumo: { produtos: number; cards: number; inativaria: number; inativados: number; bloqueados: number; ja_inativos: number; erros: number };
  itens: ItemResultado[];
};

export async function buscarCardsDuplicadosBling(): Promise<CardDuplicadoLinha[]> {
  const out: CardDuplicadoLinha[] = [];
  for (let de = 0; ; de += 1000) {
    const r = await supabase.from('vw_produto_conciliacao' as never)
      .select('cod_cadastro,sku,nome_comercial,fase,colecao,bling_n_cards')
      .gt('bling_n_cards', 1).order('cod_cadastro').order('sku').range(de, de + 999);
    if (r.error) throw r.error;
    const linhas = (r.data ?? []) as unknown as CardDuplicadoLinha[];
    out.push(...linhas);
    if (linhas.length < 1000) return out;
  }
}

async function chamar(cods: string[], dryRun: boolean, cards?: string[]): Promise<Resposta> {
  const r = await supabase.functions.invoke('bling-produto-inativar-duplicado', { body: { cods, dry_run: dryRun, ...(cards ? { cards } : {}) } });
  if (r.error) {
    const contexto = (r.error as { context?: unknown }).context;
    const corpo = contexto instanceof Response ? await contexto.clone().json().catch(() => null) : null;
    throw new Error(corpo?.erro ? typeof corpo.erro === 'string' ? corpo.erro : JSON.stringify(corpo.erro) : r.error.message);
  }
  if (!r.data || !Array.isArray(r.data.itens)) throw new Error(r.data?.erro ?? 'A ação não devolveu a prévia dos cards.');
  return r.data as Resposta;
}

export const motivoLegivel = (m: string) => /\b429\b|TOO_MANY_REQUESTS/i.test(m) ? 'Limite do Bling — tente de novo.' : m;

function Cartao({ card, oficial = false }: { card: CardResumo | CardResultado; oficial?: boolean }) {
  const resultado = 'resultado' in card ? card.resultado : null;
  const liberado = resultado === 'inativaria';
  return <div className="space-y-1 rounded-md border bg-background p-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={oficial ? 'secondary' : liberado ? 'outline' : 'destructive'}>{oficial ? 'Fica' : liberado ? 'Inativa' : resultado === 'inativado' ? 'Inativado' : resultado === 'ja_inativo' ? 'Já inativo' : 'Bloqueado'}</Badge>
      <span className="font-medium">{card.codigo || 'sem código'}</span>
      <span className="tabular-nums text-muted-foreground">Bling ID {card.bling_id}</span>
      {'saldo' in card && card.saldo !== null && <span className="text-muted-foreground">Saldo {card.saldo}</span>}
    </div>
    <p className="break-words">{card.nome || 'Sem nome no espelho'}</p>
    {'motivos' in card && !!card.motivos.length && <ul className="space-y-1 text-destructive">{card.motivos.map((m, i) => <li key={i} className="break-words">{motivoLegivel(m)}</li>)}</ul>}
  </div>;
}

export function CardsDuplicadosBling({ filtrar }: { filtrar: (p: CardDuplicadoLinha) => boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['bling-cards-duplicados'], queryFn: buscarCardsDuplicadosBling });
  const [selecao, setSelecao] = useState<Set<string>>(new Set());
  const [alvos, setAlvos] = useState<CardDuplicadoLinha[]>([]);
  const [previa, setPrevia] = useState<Resposta | null>(null);
  const [resultado, setResultado] = useState<Resposta | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const recorte = useMemo(() => (q.data ?? []).filter(filtrar), [q.data, filtrar]);
  const selecionados = recorte.filter((p) => selecao.has(p.cod_cadastro));
  const aberto = alvos.length > 0;

  const invalidar = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['bling-cards-duplicados'] }),
    qc.invalidateQueries({ queryKey: ['conciliacao-fila'] }),
    qc.invalidateQueries({ queryKey: ['conciliacao-divergencia-celulas'] }),
    qc.invalidateQueries({ queryKey: ['mesa-produto-cards-bling'] }),
    qc.invalidateQueries({ queryKey: ['bling-sync'] }),
  ]);
  const executar = useMutation({
    mutationFn: ({ produtos, dryRun, cards }: { produtos: CardDuplicadoLinha[]; dryRun: boolean; cards?: string[] }) =>
      chamar(produtos.map((p) => p.cod_cadastro), dryRun, cards),
    onSuccess: async (r, v) => {
      setFalha(r.erro ?? null);
      if (v.dryRun) { setPrevia(r); return; }
      setResultado(r);
      const concluidos = r.itens.filter((i) => i.duplicados.length > 0 && i.duplicados.every((c) => ['inativado', 'ja_inativo', 'fora_da_confirmacao'].includes(c.resultado))).map((i) => i.cod_cadastro);
      setSelecao((old) => { const n = new Set(old); concluidos.forEach((c) => n.delete(c)); return n; });
      if (r.resumo.erros) toast.error('Houve falha após a ação. Confira cada card antes de tentar de novo.');
      else if (r.resumo.inativados) toast.success(`${r.resumo.inativados} card(s) inativado(s).`);
      else toast.warning('Nenhum card foi inativado; confira os bloqueios.');
      await invalidar();
    },
    onError: (e) => { const m = formatError(e); setFalha(m); toast.error(m); },
  });
  const ocupado = executar.isPending;
  const abrir = (produtos: CardDuplicadoLinha[]) => {
    setAlvos(produtos); setPrevia(null); setResultado(null); setFalha(null);
    executar.mutate({ produtos, dryRun: true });
  };
  const fechar = () => { if (!ocupado) { setAlvos([]); setPrevia(null); setResultado(null); setFalha(null); } };
  const liberados = previa?.itens.flatMap((i) => i.duplicados.filter((c) => c.resultado === 'inativaria')) ?? [];
  const resposta = resultado ?? previa;
  const marcar = (produtos: CardDuplicadoLinha[], sim: boolean) => setSelecao((old) => { const n = new Set(old); produtos.forEach((p) => sim ? n.add(p.cod_cadastro) : n.delete(p.cod_cadastro)); return n; });
  const todos = recorte.length > 0 && recorte.every((p) => selecao.has(p.cod_cadastro));

  if (q.isLoading) return <Skeleton className="h-24 w-full" />;
  if (q.error) return <Alert variant="destructive"><AlertDescription>Não foi possível carregar os cards duplicados: {formatError(q.error)}</AlertDescription></Alert>;
  if (!recorte.length) return null;

  return <section className="space-y-3" aria-label="Cards duplicados no Bling">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-sm font-medium">Card duplicado no Bling</h2><p className="text-xs text-muted-foreground">Mantenha o card oficial e inative somente os duplicados liberados pela prévia.</p></div>
      <span className="text-xs text-muted-foreground">{recorte.length} produtos · todas as fases</span>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-sm"><Checkbox aria-label="Selecionar todos os cards duplicados" checked={todos} disabled={ocupado} onCheckedChange={(v) => marcar(recorte, v === true)} />Selecionar todos ({recorte.length})</label>
      <div className="flex gap-2">
        <BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Inativar cards duplicados" contexto={{ cods: selecionados.map((p) => p.cod_cadastro) }} size="sm" disabled={!selecionados.length || ocupado} onClick={() => abrir(selecionados)}><Trash2 className="mr-2 h-4 w-4" />Inativar duplicados ({selecionados.length})</BotaoGuardado>
        <Button variant="outline" size="sm" disabled={!selecao.size || ocupado} onClick={() => setSelecao(new Set())}><X className="mr-2 h-4 w-4" />Limpar</Button>
      </div>
    </div>
    <div className="space-y-2 sm:hidden">{recorte.map((p) => <article key={p.cod_cadastro} data-foco-id={p.cod_cadastro} className="space-y-3 rounded-md border bg-card p-3 card-shadow">
      <div className="flex items-start gap-2"><Checkbox aria-label={`Selecionar duplicado ${p.cod_cadastro}`} checked={selecao.has(p.cod_cadastro)} disabled={ocupado} onCheckedChange={(v) => marcar([p], v === true)} /><div className="min-w-0 break-words"><CodProduto chave={p.sku} /><p className="mt-1 text-sm">{p.nome_comercial ?? '—'}</p><p className="break-all text-xs text-muted-foreground">{p.sku}</p></div></div>
      <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="outline" className="font-normal">Card duplicado no Bling</Badge><span className="text-xs text-muted-foreground">{p.bling_n_cards} cards ativos</span></div>
      <BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Inativar card duplicado" contexto={{ cod: p.cod_cadastro }} variant="outline" size="sm" className="w-full" disabled={ocupado} onClick={() => abrir([p])}>Inativar</BotaoGuardado>
    </article>)}</div>
    <div className="hidden overflow-hidden rounded-md border bg-card card-shadow sm:block"><Table className="table-fixed text-xs"><TableHeader className="bg-muted"><TableRow><TableHead className="w-10" /><TableHead>Produto</TableHead><TableHead className="w-56">Divergência</TableHead><TableHead className="w-20 text-center">Cards</TableHead><TableHead className="w-32 text-right">Ação</TableHead></TableRow></TableHeader><TableBody>
      {recorte.map((p) => <TableRow key={p.cod_cadastro} data-foco-id={p.cod_cadastro}><TableCell><Checkbox aria-label={`Selecionar duplicado ${p.cod_cadastro}`} checked={selecao.has(p.cod_cadastro)} disabled={ocupado} onCheckedChange={(v) => marcar([p], v === true)} /></TableCell><TableCell className="break-words"><CodProduto chave={p.sku} /><p className="mt-1">{p.nome_comercial ?? '—'}</p><p className="break-all text-muted-foreground">{p.sku}</p><Badge variant="outline" className="mt-1 font-normal">{p.fase ?? 'sem fase'}</Badge></TableCell><TableCell><Badge variant="outline" className="whitespace-normal font-normal">Card duplicado no Bling</Badge></TableCell><TableCell className="text-center tabular-nums">{p.bling_n_cards}</TableCell><TableCell className="text-right"><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Inativar card duplicado" contexto={{ cod: p.cod_cadastro }} variant="outline" size="sm" disabled={ocupado} onClick={() => abrir([p])}>Inativar</BotaoGuardado></TableCell></TableRow>)}
    </TableBody></Table></div>

    <Dialog open={aberto} onOpenChange={(v) => { if (!v) fechar(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-4xl" onEscapeKeyDown={(e) => { if (ocupado) e.preventDefault(); }} onInteractOutside={(e) => { if (ocupado) e.preventDefault(); }}>
        <DialogHeader className="shrink-0 pr-5 text-left"><DialogTitle>{resultado ? 'Resultado da inativação' : 'Prévia — inativar card duplicado'}</DialogTitle><DialogDescription>O card oficial fica ativo. Nenhum card é excluído; a execução só muda a situação dos duplicados liberados para I.</DialogDescription></DialogHeader>
        {ocupado && <div className="flex items-center gap-2 py-8 text-sm" role="status"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{previa ? 'Refazendo as travas e inativando…' : 'Lendo cards, pedidos, NFs e saldos…'}</div>}
        {falha && <Alert variant="destructive"><AlertDescription className="break-words">{falha}</AlertDescription></Alert>}
        {resposta && <ScrollArea className="min-h-0 flex-1 rounded-md border"><div className="space-y-4 p-3">
          {resposta.itens.map((item) => <section key={item.cod_cadastro} className="space-y-2"><div><CodProduto chave={item.sku} /><span className="ml-2 text-sm font-medium">{item.nome_comercial ?? item.sku}</span></div>
            {item.oficial ? <Cartao card={item.oficial} oficial /> : <Alert variant="destructive"><AlertDescription>Sem card oficial ativo; nenhum duplicado será inativado.</AlertDescription></Alert>}
            {item.duplicados.map((card) => <Cartao key={card.bling_id} card={card} />)}
            {!item.duplicados.length && <p className="text-xs text-muted-foreground">{item.motivo ?? 'Nenhum card duplicado ativo.'}</p>}
          </section>)}
        </div></ScrollArea>}
        {resposta && <p className="shrink-0 text-xs text-muted-foreground" role="status">{resultado ? `${resposta.resumo.inativados} inativados · ${resposta.resumo.bloqueados} bloqueados · ${resposta.resumo.erros} erros` : `${resposta.resumo.inativaria} cards liberados · ${resposta.resumo.bloqueados} bloqueados`}</p>}
        <DialogFooter className="shrink-0 gap-2 border-t pt-3 sm:gap-0">{resultado ? <Button variant="outline" onClick={fechar}>Fechar</Button> : <><Button variant="outline" disabled={ocupado} onClick={fechar}>Cancelar</Button><BotaoGuardado slug="acao.produto_corrigir_externo" rotuloAcao="Confirmar inativação de cards duplicados" contexto={{ cards: liberados.map((c) => c.bling_id) }} disabled={ocupado || !liberados.length} onClick={() => executar.mutate({ produtos: alvos, dryRun: false, cards: liberados.map((c) => c.bling_id) })}>Inativar {liberados.length} card(s)</BotaoGuardado></>}</DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
