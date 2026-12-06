import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import { CheckCircle2, FileSpreadsheet, Loader2, Upload, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useNivel } from '@/hooks/useNivel';
import { sha256Hex } from '@/lib/contabil/arquivoOriginal';
import { fmtDataHora } from '@/lib/data';
import { formatError } from '@/lib/format-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  chamadaImportacaoTikTok,
  interpretarPlanilhaTikTok,
  interpretarResultadoTikTok,
  textoAvisoTikTok,
  type ResultadoTikTok,
  type TipoRelatorioTikTok,
} from './tiktokImportacao';

const ROTULO_TIPO: Record<string, string> = {
  pedidos: 'Pedidos',
  devolucoes: 'Devoluções',
  financeiro_em_espera: 'Financeiro · Em espera',
  financeiro: 'Financeiro · Em espera',
  financeiro_demonstrativo: 'Financeiro · Demonstrativo',
  financeiro_pagamentos: 'Financeiro · Pagamentos',
};

type ResultadoArquivo = {
  arquivo: string;
  tipo?: TipoRelatorioTikTok;
  resultado?: ResultadoTikTok;
  erro?: string;
};

type ImportacaoTikTok = {
  id: string;
  importado_em: string;
  tipo: string;
  arquivo_nome: string;
  linhas_lidas: number | null;
  linhas_novas: number | null;
  linhas_atualizadas: number | null;
  linhas_sem_pedido: number | null;
  status: string;
  avisos: unknown;
  erro_detalhe: string | null;
};

export function ImportarTikTokDialog({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const { temNivel } = useNivel();
  const [processando, setProcessando] = useState(false);
  const [andamento, setAndamento] = useState('');
  const [resultados, setResultados] = useState<ResultadoArquivo[]>([]);
  const historico = useQuery({
    queryKey: ['marketplace', 'tiktok', 'importacoes'],
    queryFn: async (): Promise<ImportacaoTikTok[]> => {
      const { data, error } = await supabase.from('tiktok_importacao')
        .select('id,importado_em,tipo,arquivo_nome,linhas_lidas,linhas_novas,linhas_atualizadas,linhas_sem_pedido,status,avisos,erro_detalhe')
        .order('importado_em', { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

  async function importar(arquivos: File[]) {
    if (!temNivel(4)) {
      toast.error('Você não tem permissão para importar relatórios do TikTok.');
      return;
    }
    setProcessando(true);
    let importados = 0;
    for (let i = 0; i < arquivos.length; i++) {
      const arquivo = arquivos[i];
      setAndamento(`Lendo ${i + 1} de ${arquivos.length}: ${arquivo.name}`);
      try {
        const bytes = await arquivo.arrayBuffer();
        const [sha, workbook] = await Promise.all([
          sha256Hex(bytes),
          Promise.resolve(XLSX.read(bytes, { type: 'array', cellDates: false })),
        ]);
        const planilha = interpretarPlanilhaTikTok(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[workbook.SheetNames[0]], {
          header: 1, raw: false, defval: '',
        }));
        setAndamento(`Importando ${i + 1} de ${arquivos.length}: ${arquivo.name}`);
        const chamada = chamadaImportacaoTikTok(planilha, arquivo.name, sha);
        const resposta = chamada.rpc === 'fn_tiktok_importar_devolucoes'
          ? await supabase.rpc(chamada.rpc, chamada.args)
          : chamada.rpc === 'fn_tiktok_importar_pedidos'
            ? await supabase.rpc(chamada.rpc, chamada.args)
            : await supabase.rpc(chamada.rpc, chamada.args);
        const { data, error } = resposta;
        if (error) throw error;
        const resultado = interpretarResultadoTikTok(data);
        importados++;
        setResultados(atual => [...atual, { arquivo: arquivo.name, tipo: planilha.tipo, resultado }]);
        toast.success(`${arquivo.name}: importação concluída.`);
      } catch (e) {
        const mensagem = formatError(e);
        setResultados(atual => [...atual, { arquivo: arquivo.name, erro: mensagem }]);
        toast.error(`${arquivo.name}: ${mensagem}`);
      }
    }
    setAndamento('');
    setProcessando(false);
    if (importados > 0) await qc.invalidateQueries();
  }

  return <Dialog open onOpenChange={aberto => { if (!aberto && !processando) onClose(); }}>
    <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>Importar TikTok</DialogTitle>
        <DialogDescription>Relatórios .xlsx ou .xls do TikTok Seller Center. O tipo é detectado pelo cabeçalho.</DialogDescription>
      </DialogHeader>
      <Tabs defaultValue="importar" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="w-fit"><TabsTrigger value="importar">Importar</TabsTrigger><TabsTrigger value="historico">Histórico</TabsTrigger></TabsList>
        <TabsContent value="importar" className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <input ref={input} type="file" multiple accept=".xlsx,.xls" className="hidden" aria-label="Arquivos do TikTok Seller Center"
            onChange={e => { const arquivos = Array.from(e.target.files ?? []); if (arquivos.length) void importar(arquivos); e.target.value = ''; }} />
          <button type="button" disabled={processando} onClick={() => input.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/20 px-4 py-8 text-center transition-colors hover:bg-muted/40 disabled:cursor-wait disabled:opacity-60">
            {processando ? <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /> : <Upload className="h-7 w-7 text-muted-foreground" />}
            <span className="text-sm font-medium">{processando ? 'Processando arquivos…' : 'Escolher um ou mais arquivos'}</span>
            <span className="max-w-lg text-xs text-muted-foreground">Pedidos, devoluções ou financeiro “Em espera”. Os arquivos entram um por vez, nesta ordem.</span>
          </button>
          {andamento && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{andamento}</p>}
          {resultados.length > 0 && <div className="space-y-3">{resultados.map((item, i) => <ResultadoArquivoCard key={`${item.arquivo}-${i}`} item={item} />)}</div>}
          {!resultados.length && !processando && <div className="flex items-center justify-center gap-2 rounded-lg border bg-card p-5 text-sm text-muted-foreground"><FileSpreadsheet className="h-4 w-4" />O resultado de cada arquivo aparece aqui.</div>}
        </TabsContent>
        <TabsContent value="historico" className="min-h-0 flex-1 overflow-auto pr-1">
          {historico.isLoading ? <div className="space-y-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
            : historico.error ? <p role="alert" className="text-sm text-destructive">{formatError(historico.error)}</p>
            : !historico.data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma importação registrada.</p>
            : <Table containerClassName="rounded-md border" className="min-w-[900px]">
              <TableHeader><TableRow><TableHead>Importado em</TableHead><TableHead>Tipo</TableHead><TableHead>Arquivo</TableHead><TableHead className="text-right">Lidas</TableHead><TableHead className="text-right">Novas</TableHead><TableHead className="text-right">Atualizadas</TableHead><TableHead className="text-right">Sem par no SNCF</TableHead><TableHead>Status</TableHead><TableHead>Avisos</TableHead></TableRow></TableHeader>
              <TableBody>{historico.data.map(item => {
                const avisos = Array.isArray(item.avisos) ? item.avisos : [];
                return <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap text-xs">{fmtDataHora(item.importado_em)}</TableCell>
                  <TableCell className="text-xs">{ROTULO_TIPO[item.tipo] ?? item.tipo}</TableCell>
                  <TableCell className="max-w-[240px] break-all text-xs">{item.arquivo_nome}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.linhas_lidas ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.linhas_novas ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.linhas_atualizadas ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.linhas_sem_pedido ?? 0}</TableCell>
                  <TableCell><Badge variant={item.status === 'erro' ? 'destructive' : item.status === 'parcial' ? 'outline' : 'secondary'}>{item.status}</Badge></TableCell>
                  <TableCell className="max-w-[280px] text-xs">
                    {avisos.length ? <details><summary className="cursor-pointer">{avisos.length} aviso{avisos.length === 1 ? '' : 's'}</summary><ul className="mt-1 list-disc space-y-1 pl-4">{avisos.map((aviso, i) => <li key={i}>{textoAvisoTikTok(aviso)}</li>)}</ul></details> : item.erro_detalhe || '—'}
                  </TableCell>
                </TableRow>;
              })}</TableBody>
            </Table>}
        </TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>;
}

function ResultadoArquivoCard({ item }: { item: ResultadoArquivo }) {
  if (item.erro) return <section className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
    <div className="flex items-start gap-2"><XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><div className="min-w-0"><p className="break-all text-sm font-medium">{item.arquivo}</p><p role="alert" className="mt-1 text-sm text-destructive">{item.erro}</p></div></div>
  </section>;
  const r = item.resultado!;
  const tipo = item.tipo === 'financeiro' ? 'financeiro' : item.tipo!;
  return <section className="rounded-lg border bg-card p-3">
    <div className="flex flex-wrap items-center gap-2"><CheckCircle2 className="h-4 w-4 text-success" /><p className="break-all text-sm font-medium">{item.arquivo}</p><Badge variant="secondary">{ROTULO_TIPO[tipo]}</Badge></div>
    <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Contador rotulo="Lidas" valor={r.lidas} /><Contador rotulo="Novas" valor={r.novas} /><Contador rotulo="Atualizadas" valor={r.atualizadas} />
      <Contador rotulo="Sem par no SNCF" valor={r.semPedido} /><Contador rotulo="Devoluções abertas" valor={r.devolucoesAbertas} /><Contador rotulo="Avisos" valor={r.avisos.length} />
    </dl>
    {r.avisos.length > 0 && <ul className="mt-3 list-disc space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 pl-7 text-xs text-warning-strong">{r.avisos.map((aviso, i) => <li key={i}>{textoAvisoTikTok(aviso)}</li>)}</ul>}
  </section>;
}

function Contador({ rotulo, valor }: { rotulo: string; valor: number }) {
  return <div><dt className="text-[11px] text-muted-foreground">{rotulo}</dt><dd className="text-lg font-medium tabular-nums">{valor}</dd></div>;
}
