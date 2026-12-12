import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { formatError } from '@/lib/format-error';
import { useEstadoTela } from '@/lib/navegacao';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { fmtBRL, fmtPct, fmtData, fmtCompetencia } from './fmt';
import { aprovarLoteValidacao, erroAjusteValidacao, valorValidacao } from './validacao';
import { rotuloTaxaFixa } from '@/lib/comissao/regua';

type Linha = Database['public']['Views']['vw_comissao_validacao']['Row'];
type Decisao = { tipo: 'aprovar' | 'ajustar' | 'lote'; linhas: Linha[] };
const CHAVES = ['comissao-validacao', 'comissao-aguardando-diretoria', 'comissao-a-apurar', 'comissao-posicao'];

export function MesaValidacao() {
  const qc = useQueryClient();
  const [filtros, setFiltros] = useEstadoTela({ competencia: 'todos', representante: 'todos' }, { prefixo: 'validacao' });
  const [dec, setDec] = useState<Decisao | null>(null);
  const [valor, setValor] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['comissao-validacao'],
    queryFn: async () => {
      const linhas: Linha[] = [];
      for (let inicio = 0; ; inicio += 500) {
        const { data, error } = await supabase.from('vw_comissao_validacao').select('*')
          .order('representante').order('competencia', { ascending: false }).order('apuracao_id').range(inicio, inicio + 499);
        if (error) throw error;
        linhas.push(...data);
        if (data.length < 500) return linhas;
      }
    },
  });
  const ultima = useQuery({
    queryKey: ['comissao-validacao', 'ultima'],
    enabled: q.isSuccess && q.data.length === 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('comissao_apuracao')
        .select('validado_em,validado_por').not('validacao_decisao', 'is', null)
        .not('validado_em', 'is', null).order('validado_em', { ascending: false })
        .order('id').limit(1).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      if (!data.validado_por) return { ...data, nome: null };
      const perfil = await supabase.from('profiles').select('full_name')
        .eq('user_id', data.validado_por).maybeSingle();
      if (perfil.error) throw perfil.error;
      return { ...data, nome: perfil.data?.full_name ?? null };
    },
  });
  async function invalidar() {
    await Promise.all(CHAVES.map(chave => qc.invalidateQueries({ queryKey: [chave] })));
  }
  async function validar(linha: Linha, tipo: 'aprovar' | 'ajustar') {
    if (!linha.apuracao_id) throw new Error('Comissão sem identificador de apuração.');
    const { data, error } = await supabase.rpc('fn_comissao_validar', {
      p_apuracao_id: linha.apuracao_id, p_decisao: tipo,
      p_valor: tipo === 'ajustar' ? valorValidacao(valor)! : 0, p_motivo: motivo.trim(),
    });
    if (error) throw error;
    const resultado = data as { ok?: boolean; erro?: string } | null;
    if (resultado?.ok !== true) throw new Error(resultado?.erro || 'O banco não confirmou a validação.');
  }
  const decisao = useMutation({
    mutationFn: async (alvo: Decisao) => {
      if (alvo.tipo === 'lote') return aprovarLoteValidacao(alvo.linhas, linha => validar(linha, 'aprovar'));
      if (alvo.tipo === 'ajustar') {
        const falha = erroAjusteValidacao(valor, motivo);
        if (falha) throw new Error(falha);
      }
      await validar(alvo.linhas[0], alvo.tipo);
      return null;
    },
    onSuccess: async (resultado, alvo) => {
      await invalidar();
      if (resultado) {
        const resumo = `${resultado.aprovadas} aprovada(s) · ${resultado.erros.length} erro(s)`;
        if (resultado.erros.length) {
          toast.warning(resumo);
          setErro(`${resumo}\n${resultado.erros.map(e => `${e.linha.pedido ?? '—'} · NF ${e.linha.nf_numero ?? '—'}: ${formatError(e.erro)}`).join('\n')}`);
          setDec({ ...alvo, linhas: resultado.erros.map(e => e.linha) });
          return;
        }
        toast.success(resumo);
      } else toast.success(alvo.tipo === 'aprovar' ? 'Comissão aprovada.' : 'Comissão ajustada.');
      setDec(null);
    },
    onError: e => setErro(formatError(e)),
  });
  function abrir(tipo: Decisao['tipo'], linhas: Linha[]) {
    setDec({ tipo, linhas }); setMotivo(''); setErro(null);
    setValor(Number(linhas[0]?.valor_devido ?? 0).toFixed(2).replace('.', ','));
  }
  const linhas = q.data ?? [];
  const competencias = [...new Set(linhas.map(l => l.competencia).filter(Boolean))].sort().reverse();
  const representantes = [...new Map(linhas.map(l => [l.vendedor_id ?? l.representante ?? 'sem-nome', l.representante ?? '(sem nome)'])).entries()];
  const recorte = linhas.filter(l => (filtros.competencia === 'todos' || l.competencia === filtros.competencia)
    && (filtros.representante === 'todos' || (l.vendedor_id ?? l.representante ?? 'sem-nome') === filtros.representante));
  const grupos = new Map<string, Linha[]>();
  for (const linha of recorte) {
    const chave = linha.vendedor_id ?? linha.representante ?? 'sem-nome';
    grupos.set(chave, [...(grupos.get(chave) ?? []), linha]);
  }
  const total = (linhas: Linha[]) => linhas.reduce((s, l) => s + Number(l.valor_devido ?? 0), 0);
  const atual = dec?.linhas[0];
  const digitado = valorValidacao(valor);
  const diferenca = digitado === null ? null : digitado - Number(atual?.valor_calculado ?? 0);
  return <Card className="border-warning/40">
    <CardHeader className="space-y-1">
      <CardTitle className="text-base">Validação comercial ({recorte.length})</CardTitle>
      <p className="text-xs text-muted-foreground">Comissão nova só entra na liberação depois de validada. Ajuste exige motivo e fica registrado.</p>
    </CardHeader>
    <CardContent className="space-y-4">
      {q.isPending ? <p className="text-sm text-muted-foreground">Carregando validação comercial…</p>
        : q.error ? <Alert variant="destructive"><AlertDescription>Falha ao carregar validação comercial: {formatError(q.error)}</AlertDescription></Alert>
        : !linhas.length ? <div className="space-y-1">
          <p className="text-sm">Nada aguardando validação</p>
          {ultima.isPending ? <p className="text-xs text-muted-foreground">Carregando última validação…</p>
            : ultima.error ? <Alert variant="destructive"><AlertDescription>Falha ao carregar última validação: {formatError(ultima.error)}</AlertDescription></Alert>
            : <p className="text-xs text-muted-foreground">{ultima.data
              ? `Última validação: ${new Date(ultima.data.validado_em!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} por ${ultima.data.nome ?? 'Nome não disponível'}`
              : 'Última validação: nenhuma registrada'}</p>}
        </div> : <>
      <div className="flex flex-wrap gap-3">
        <div className="space-y-1"><Label htmlFor="validacao-competencia">Competência</Label>
          <Select value={filtros.competencia} onValueChange={competencia => setFiltros({ competencia })}><SelectTrigger id="validacao-competencia" className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos</SelectItem>{competencias.map(c => <SelectItem key={c} value={c!}>{fmtCompetencia(c)}</SelectItem>)}</SelectContent></Select>
        </div>
        <div className="space-y-1"><Label htmlFor="validacao-representante">Representante</Label>
          <Select value={filtros.representante} onValueChange={representante => setFiltros({ representante })}><SelectTrigger id="validacao-representante" className="w-64"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos</SelectItem>{representantes.map(([id, nome]) => <SelectItem key={id} value={id}>{nome}</SelectItem>)}</SelectContent></Select>
        </div>
      </div>
      <Table><TableHeader><TableRow>
        {['Pedido', 'Cliente', 'NF', 'Emissão', 'Valor tabela', 'Valor NF p/ desconto', '% Desconto', '% Campanha', 'Corte régua (p.p.)', 'Taxas', 'Comissão calculada', 'Ações'].map((col, i) => <TableHead key={col} className={i === 11 ? 'sticky right-0 z-10 bg-muted text-right whitespace-nowrap' : i >= 4 && i !== 9 ? 'text-right whitespace-nowrap' : 'whitespace-nowrap'}>{col}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody>{[...grupos].map(([id, linhas]) => <Fragment key={id}>
        <TableRow className="bg-muted/50"><TableCell colSpan={12}><div className="flex flex-wrap items-center gap-3"><span className="font-medium">{linhas[0].representante ?? '(sem nome)'} · Subtotal {fmtBRL(total(linhas))}</span><Button size="sm" variant="outline" disabled={decisao.isPending} onClick={() => abrir('lote', linhas)}>Aprovar todos do representante</Button></div></TableCell></TableRow>
        {linhas.map(l => <TableRow key={l.apuracao_id}>
          <TableCell>{l.pedido ?? '—'}</TableCell><TableCell>{l.cliente ?? '—'}</TableCell><TableCell>{l.nf_numero ?? '—'}</TableCell><TableCell className="whitespace-nowrap">{fmtData(l.data_emissao)}</TableCell>
          <TableCell className="text-right">{fmtBRL(l.valor_tabela)}</TableCell><TableCell className="text-right">{fmtBRL(l.valor_nf_desconto)}</TableCell><TableCell className="text-right">{fmtPct(l.desconto_pct)}</TableCell><TableCell className="text-right">{fmtPct(l.desconto_campanha_pct)}</TableCell><TableCell className="text-right">{rotuloTaxaFixa(l.taxa_fixa_pct) ?? (Number(l.ajuste_pp ?? 0) === 0 ? '—' : fmtPct(l.ajuste_pp, ' p.p.', 1))}</TableCell><TableCell>{rotuloTaxaFixa(l.taxa_fixa_pct) ? `${rotuloTaxaFixa(l.taxa_fixa_pct)} · ${l.taxas ?? '—'}` : (l.taxas ?? '—')}</TableCell><TableCell className="text-right font-medium">{fmtBRL(l.valor_calculado)}</TableCell>
          <TableCell className="sticky right-0 bg-card text-right whitespace-nowrap"><Button size="sm" className="mr-1" disabled={decisao.isPending} onClick={() => abrir('aprovar', [l])}>Aprovar</Button><Button size="sm" variant="outline" disabled={decisao.isPending} onClick={() => abrir('ajustar', [l])}>Ajustar</Button></TableCell>
        </TableRow>)}
      </Fragment>)}{!recorte.length && <TableRow><TableCell colSpan={12} className="text-center text-muted-foreground">Nenhuma comissão neste filtro.</TableCell></TableRow>}</TableBody>
      <TableFooter><TableRow><TableCell colSpan={10}>Total geral</TableCell><TableCell className="text-right">{fmtBRL(total(recorte))}</TableCell><TableCell /></TableRow></TableFooter></Table>
      </>}
    </CardContent>
    <Dialog open={!!dec} onOpenChange={aberto => { if (!aberto && !decisao.isPending) setDec(null); }}><DialogContent onEscapeKeyDown={e => { if (decisao.isPending) e.preventDefault(); }} onInteractOutside={e => { if (decisao.isPending) e.preventDefault(); }}>
      <DialogHeader><DialogTitle>{dec?.tipo === 'lote' ? 'Aprovar todos do representante?' : dec?.tipo === 'ajustar' ? 'Ajustar comissão' : 'Aprovar comissão?'}</DialogTitle><DialogDescription>
        {atual && (dec?.tipo === 'lote' ? `${atual.representante} · ${dec.linhas.length} comissão(ões) · ${fmtBRL(total(dec.linhas))}` : `${atual.representante} · ${atual.pedido ?? '—'} · NF ${atual.nf_numero ?? '—'} · ${fmtBRL(atual.valor_devido)}`)}
      </DialogDescription></DialogHeader>
      {dec?.tipo === 'ajustar' && <div className="space-y-1"><Label htmlFor="comissao-correta">Comissão correta (R$)</Label><Input id="comissao-correta" inputMode="decimal" value={valor} disabled={decisao.isPending} onChange={e => setValor(e.target.value)} /><p className="text-sm text-muted-foreground">Diferença em relação ao calculado: {diferenca === null ? '—' : `${diferenca > 0 ? '+' : ''}${fmtBRL(diferenca)}`}</p></div>}
      <div className="space-y-1"><Label htmlFor="motivo-validacao">{dec?.tipo === 'ajustar' ? 'Motivo *' : 'Observação (opcional)'}</Label><Textarea id="motivo-validacao" value={motivo} disabled={decisao.isPending} onChange={e => setMotivo(e.target.value)} />{dec?.tipo === 'ajustar' && <p className="text-xs text-muted-foreground">Mínimo de 10 caracteres.</p>}</div>
      {erro && <p role="alert" className="whitespace-pre-line rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">{erro}</p>}
      <DialogFooter><Button variant="outline" disabled={decisao.isPending} onClick={() => setDec(null)}>Cancelar</Button><Button disabled={decisao.isPending || (dec?.tipo === 'ajustar' && !!erroAjusteValidacao(valor, motivo))} onClick={() => { if (dec) { setErro(null); decisao.mutate(dec); } }}>{decisao.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{dec?.tipo === 'ajustar' ? 'Confirmar ajuste' : 'Aprovar'}</Button></DialogFooter>
    </DialogContent></Dialog>
  </Card>;
}
