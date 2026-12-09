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
import {
  chamadaStatusTikTok,
  ehPlanilhaStatusTikTok,
  interpretarPreviewStatus,
  interpretarResultadoStatus,
  lerPlanilhaStatusTikTok,
  ROTULO_ESTADO_TIKTOK,
  type CelulaTikTok,
  type PedidoStatusTikTok,
  type PreviewStatusTikTok,
  type ResultadoStatusTikTok,
} from './tiktokStatusImportacao';

const ROTULO_TIPO: Record<string, string> = {
  pedidos: 'Pedidos',
  status: 'Status dos pedidos',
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

type PreviewArquivoStatus = {
  arquivo: string;
  sha: string;
  pedidos: PedidoStatusTikTok[];
  linhasSku: number;
  preview: PreviewStatusTikTok;
};

export function ImportarTikTokDialog({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const { temNivel } = useNivel();
  const [processando, setProcessando] = useState(false);
  const [andamento, setAndamento] = useState('');
  const [resultados, setResultados] = useState<ResultadoArquivo[]>([]);
  const [statusArquivo, setStatusArquivo] = useState<PreviewArquivoStatus | null>(null);
  const [statusResultado, setStatusResultado] = useState<ResultadoStatusTikTok | null>(null);
  const historico = useQuery({
    queryKey: ['marketplace', 'tiktok', 'importacoes'],
    queryFn: async (): Promise<ImportacaoTikTok[]> => {
      const [antigas, status] = await Promise.all([
        supabase.from('tiktok_importacao')
          .select('id,importado_em,tipo,arquivo_nome,linhas_lidas,linhas_novas,linhas_atualizadas,linhas_sem_pedido,status,avisos,erro_detalhe')
          .order('importado_em', { ascending: false }).limit(20),
        supabase.from('tiktok_status_importacao')
          .select('id,importado_em,arquivo_nome,linhas_lidas,linhas_novas,linhas_atualizadas,linhas_sem_pedido,status,avisos,erro_detalhe')
          .order('importado_em', { ascending: false }).limit(20),
      ]);
      if (antigas.error) throw antigas.error;
      if (status.error) throw status.error;
      const novas = (status.data ?? []).map(item => ({ ...item, tipo: 'status' }));
      return [...(antigas.data ?? []), ...novas]
        .sort((a, b) => b.importado_em.localeCompare(a.importado_em)).slice(0, 30);
    },
  });

  async function importar(arquivos: File[]) {
    if (!temNivel(4)) {
      toast.error('Você não tem permissão para importar relatórios do TikTok.');
      return;
    }
    setProcessando(true);
    setStatusArquivo(null);
    setStatusResultado(null);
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
        const abaStatus = workbook.Sheets.OrderSKUList;
        if (abaStatus) {
          const matrizStatus = XLSX.utils.sheet_to_json<CelulaTikTok[]>(abaStatus, { header: 1, raw: false, defval: '' });
          if (ehPlanilhaStatusTikTok(matrizStatus)) {
            const lido = lerPlanilhaStatusTikTok(matrizStatus);
            setAndamento(`Preparando a prévia de ${arquivo.name}…`);
            const chamada = chamadaStatusTikTok('preview', arquivo.name, sha, lido.pedidos);
            const { data, error } = await supabase.rpc(chamada.rpc, chamada.args);
            if (error) throw error;
            const preview = interpretarPreviewStatus(data);
            setStatusArquivo({ arquivo: arquivo.name, sha, pedidos: lido.pedidos, linhasSku: lido.linhasLidas, preview });
            if (arquivos.length > 1) toast.info('A planilha de status precisa ser confirmada sozinha; os arquivos seguintes não foram processados.');
            break;
          }
        }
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

  async function aplicarStatus() {
    if (!statusArquivo || statusResultado) return;
    setProcessando(true);
    setAndamento('Aplicando o status dos pedidos casados…');
    try {
      const chamada = chamadaStatusTikTok('aplicar', statusArquivo.arquivo, statusArquivo.sha, statusArquivo.pedidos);
      const { data, error } = await supabase.rpc(chamada.rpc, chamada.args);
      if (error) throw error;
      const resultado = interpretarResultadoStatus(data);
      setStatusResultado(resultado);
      if (resultado.ja_importado) toast.info('Este arquivo já tinha sido importado; nenhum efeito foi reaplicado.');
      else toast.success(`Status aplicado em ${resultado.aplicados ?? 0} pedido(s).`);
      await qc.invalidateQueries();
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setAndamento('');
      setProcessando(false);
    }
  }

  return <Dialog open onOpenChange={aberto => { if (!aberto && !processando) onClose(); }}>
    <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>Importar planilha TikTok</DialogTitle>
        <DialogDescription>Relatórios .xlsx ou .xls do TikTok Seller Center. A planilha de status mostra uma prévia antes de aplicar.</DialogDescription>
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
            <span className="max-w-lg text-xs text-muted-foreground">Status dos pedidos (OrderSKUList), devoluções ou financeiro. Nada do status é aplicado antes da sua confirmação.</span>
          </button>
          {andamento && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{andamento}</p>}
          {statusArquivo && <PreviewStatusCard arquivo={statusArquivo} resultado={statusResultado} processando={processando} onAplicar={() => void aplicarStatus()} />}
          {resultados.length > 0 && <div className="space-y-3">{resultados.map((item, i) => <ResultadoArquivoCard key={`${item.arquivo}-${i}`} item={item} />)}</div>}
          {!statusArquivo && !resultados.length && !processando && <div className="flex items-center justify-center gap-2 rounded-lg border bg-card p-5 text-sm text-muted-foreground"><FileSpreadsheet className="h-4 w-4" />A prévia ou o resultado de cada arquivo aparece aqui.</div>}
        </TabsContent>
        <TabsContent value="historico" className="min-h-0 flex-1 overflow-auto pr-1">
          {historico.isLoading ? <div className="space-y-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
            : historico.error ? <p role="alert" className="text-sm text-destructive">{formatError(historico.error)}</p>
            : !historico.data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma importação registrada.</p>
            : <Table containerClassName="rounded-md border" className="min-w-[900px]">
              <TableHeader><TableRow><TableHead>Importado em</TableHead><TableHead>Tipo</TableHead><TableHead>Arquivo</TableHead><TableHead className="text-right">Lidas</TableHead><TableHead className="text-right">Casadas/Novas</TableHead><TableHead className="text-right">Aplicadas/Atualizadas</TableHead><TableHead className="text-right">Sem par no SNCF</TableHead><TableHead>Status</TableHead><TableHead>Avisos</TableHead></TableRow></TableHeader>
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

function PreviewStatusCard({ arquivo, resultado, processando, onAplicar }: { arquivo: PreviewArquivoStatus; resultado: ResultadoStatusTikTok | null; processando: boolean; onAplicar: () => void }) {
  const p = arquivo.preview;
  return <section className="space-y-3 rounded-lg border bg-card p-3">
    <div className="flex flex-wrap items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-muted-foreground" /><p className="break-all text-sm font-medium">{arquivo.arquivo}</p><Badge variant="secondary">Status dos pedidos</Badge></div>
    <p className="text-xs text-muted-foreground">{arquivo.linhasSku} linha(s) de SKU agregada(s) em {p.total} pedido(s). A linha de descrição do Seller Center foi ignorada.</p>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Contador rotulo="Casados" valor={p.casados} /><Contador rotulo="Não encontrados" valor={p.nao_encontrados} />
      <Contador rotulo="Com mudança prevista" valor={p.alterados} /><Contador rotulo="Pedidos no arquivo" valor={p.total} />
    </dl>
    {p.ja_importado && <p className="rounded-md border border-info/40 bg-info/10 p-3 text-sm text-info-strong">Este arquivo já foi importado. A reimportação não duplica o lote nem reaplica efeitos.</p>}
    <Table containerClassName="rounded-md border" className="min-w-[760px]">
      <TableHeader><TableRow><TableHead>Order ID</TableHead><TableHead>Pedido SNCF</TableHead><TableHead>Status no TikTok</TableHead><TableHead>O que muda</TableHead></TableRow></TableHeader>
      <TableBody>{p.pedidos.map(linha => <TableRow key={linha.order_id}>
        <TableCell className="break-all font-mono text-xs">{linha.order_id}</TableCell>
        <TableCell className="text-xs">{linha.id_externo ?? <span className="text-warning-strong">Não encontrado</span>}</TableCell>
        <TableCell className="text-xs"><div>{[linha.status, linha.substatus].filter(Boolean).join(' / ') || '—'}</div><Badge variant="outline" className="mt-1">{ROTULO_ESTADO_TIKTOK[linha.estado_canonico] ?? linha.estado_canonico}</Badge></TableCell>
        <TableCell className="max-w-[460px] text-xs">{linha.erro ? <span className="text-destructive">{linha.erro}</span> : linha.mudancas?.length ? <ul className="list-disc space-y-1 pl-4">{linha.mudancas.map((mudanca, i) => <li key={i}>{mudanca}</li>)}</ul> : <span className="text-muted-foreground">Somente atualizar o snapshot; nenhum efeito operacional.</span>}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
    {resultado && <div className="rounded-md border border-success/40 bg-success/10 p-3 text-sm text-success-strong">
      <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4" />{resultado.ja_importado ? 'Arquivo já importado; nada reaplicado.' : 'Importação concluída.'}</p>
      <p className="mt-1">{resultado.aplicados ?? resultado.alterados ?? 0} pedido(s) processado(s) · {resultado.nao_encontrados} não encontrado(s) · {resultado.erros ?? 0} erro(s).</p>
    </div>}
    <div className="flex justify-end"><Button onClick={onAplicar} disabled={processando || p.ja_importado || !!resultado || !p.casados}>
      {processando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Aplicar status nos pedidos casados
    </Button></div>
  </section>;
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
