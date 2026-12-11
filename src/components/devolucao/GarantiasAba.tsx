import { useMemo } from "react";
import { BonificacaoProvider, TagBonificadoPedido } from "@/components/pedidos/BonificacaoContexto";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FilterInput } from "@/components/ui/filter-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CHAVE_GARANTIA, CartaoCaso, DESFECHO, VARIACAO, lerCasos, type GarantiaCaso } from "@/components/pedidos/GarantiaPedido";
import { AndamentoCaso } from "@/components/processos/AndamentoCaso";
import { agruparAbertasPorCaso, fmtPrazoCurto, useProcessoTarefas } from "@/hooks/processos/useProcessoTarefas";
import { useEstadoTela } from "@/lib/navegacao";
import { filtrarGarantias, garantiaAberta, passosDasGarantias, type SituacaoGarantia } from "@/lib/devolucao/garantiasAba";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { formatError } from "@/lib/format-error";

/** Todos os casos (poucos): a aba, o contador e o ícone das devoluções leem a mesma consulta. */
export function useGarantiaCasos(enabled = true) {
  return useQuery({ queryKey: [CHAVE_GARANTIA, "todos"], enabled, queryFn: () => lerCasos(null) });
}

const RESPOSTA: Record<string, string> = { extravio: "Extravio", entrega_confirmada: "Entrega confirmada" };

export function GarantiasAba() {
  const q = useGarantiaCasos();
  const procQ = useProcessoTarefas();
  const [nav, setNav] = useEstadoTela({ sit: "abertos", q: "", passo: "", desf: "" }, { prefixo: "g", replaceKeys: ["q"] });
  const linhas = useMemo(() => filtrarGarantias(q.data ?? [], { situacao: nav.sit as SituacaoGarantia, busca: nav.q, passo: nav.passo, desfecho: nav.desf }), [q.data, nav.sit, nav.q, nav.passo, nav.desf]);
  const passos = useMemo(() => passosDasGarantias(q.data ?? []), [q.data]);
  const abertasPorCaso = useMemo(() => agruparAbertasPorCaso(procQ.data), [procQ.data]);
  // ?caso= é a URL canônica do caso (Fila de Processos); sem prefixo para o link ficar curto.
  const [params, setParams] = useSearchParams();
  const casoId = params.get("caso");
  const aberto = (q.data ?? []).find((c) => c.id === casoId) ?? null;
  const abrir = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("caso", id); else n.delete("caso"); return n; });

  if (q.isError) return <p className="text-sm text-destructive">{formatError(q.error)}</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={nav.sit} onValueChange={(v) => setNav({ sit: v })}>
          <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="abertos">Abertos</SelectItem><SelectItem value="encerrados">Encerrados</SelectItem><SelectItem value="todos">Todos</SelectItem></SelectContent>
        </Select>
        <FilterInput value={nav.q} active={!!nav.q} onChange={(e) => setNav({ q: e.target.value })} placeholder="Buscar por pedido ou cliente" className="h-8 w-64 text-xs" />
        <Select value={nav.passo || "todos"} onValueChange={(v) => setNav({ passo: v === "todos" ? "" : v })}>
          <SelectTrigger className="h-8 w-56 text-xs"><SelectValue placeholder="Passo atual" /></SelectTrigger>
          <SelectContent><SelectItem value="todos">Todos os passos</SelectItem>{passos.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={nav.desf || "todos"} onValueChange={(v) => setNav({ desf: v === "todos" ? "" : v })}>
          <SelectTrigger className="h-8 w-56 text-xs"><SelectValue placeholder="Desfecho" /></SelectTrigger>
          <SelectContent><SelectItem value="todos">Todos os desfechos</SelectItem>{Object.entries(DESFECHO).map(([v, r]) => <SelectItem key={v} value={v}>{r}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : !linhas.length ? <p className="text-sm text-muted-foreground">Nenhum caso de garantia neste filtro.</p> : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Caso</TableHead><TableHead>Cliente</TableHead><TableHead>Variação</TableHead><TableHead>Motivo</TableHead>
              <TableHead>Passo atual</TableHead><TableHead>Prazo</TableHead><TableHead>Correios</TableHead><TableHead className="text-right">Vigia</TableHead>
              <TableHead>Devolução</TableHead><TableHead>Desfecho</TableHead><TableHead className="text-right">Custo</TableHead><TableHead>Aberto / encerrado</TableHead>
            </TableRow></TableHeader>
            <BonificacaoProvider ids={linhas.map((c) => c.pedido_reposicao_id).filter(Boolean) as string[]}>
            <TableBody>
              {linhas.map((c) => (
                <TableRow key={c.id} data-foco-id={c.id} className="cursor-pointer text-xs" onClick={() => abrir(c.id)}>
                  <TableCell className="whitespace-nowrap font-medium" onClick={(e) => e.stopPropagation()}>
                    <Link className="underline-offset-2 hover:underline" to={`/pedidos/${c.pedido_origem_id}`}>{c.origem_id_externo}</Link> → <Link className="underline-offset-2 hover:underline" to={`/pedidos/${c.pedido_reposicao_id}`}>{c.reposicao_id_externo}</Link> <TagBonificadoPedido pedidoId={c.pedido_reposicao_id} />
                  </TableCell>
                  <TableCell>{c.cliente_nome ?? "—"}</TableCell>
                  <TableCell>{c.variacao === "nao_recebeu" ? "Não recebeu" : "Avariado/errado"}</TableCell>
                  <TableCell>{c.motivo_nome ?? c.motivo_codigo ?? "—"}</TableCell>
                  <TableCell>{c.passo_atual ?? "—"}{c.passo_area && <span className="block text-muted-foreground">{c.passo_area}</span>}</TableCell>
                  <TableCell className={c.passo_atrasado ? "whitespace-nowrap font-medium text-destructive" : "whitespace-nowrap"}>
                    {c.passo_atrasado && <AlertTriangle className="mr-1 inline h-3 w-3" aria-label="Atrasado" />}{fmtPrazoCurto(c.passo_prazo)}
                  </TableCell>
                  <TableCell>{c.contestacao_resposta ? RESPOSTA[c.contestacao_resposta] : c.variacao === "nao_recebeu" && garantiaAberta(c) ? "Aguardando" : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.vigia_dias_restantes == null ? "—" : `${c.vigia_dias_restantes} d`}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    {c.devolucao_id ? <Link className="underline-offset-2 hover:underline" to={`/devolucoes?aba=funil&detalhe=${c.devolucao_id}&q=${encodeURIComponent(c.devolucao_numero ?? "")}`}>{c.devolucao_numero}</Link> : "—"}
                  </TableCell>
                  <TableCell>{c.desfecho ? DESFECHO[c.desfecho] ?? c.desfecho : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.custo_concessao == null ? "—" : formatBRL(c.custo_concessao)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDateBR(c.criado_em)}{c.encerrado_em && ` / ${formatDateBR(c.encerrado_em)}`}</TableCell>
                </TableRow>
              ))}
            </TableBody></BonificacaoProvider>
          </Table>
        </div>
      )}
      <Sheet open={!!aberto} onOpenChange={(o) => { if (!o) abrir(null); }}>
        <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-xl">
          {aberto && <GavetaGarantia caso={aberto} tarefas={abertasPorCaso.get(`garantia:${aberto.id}`) ?? []} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function GavetaGarantia({ caso, tarefas }: { caso: GarantiaCaso; tarefas: { tarefa_id: string; passo_nome: string | null; area_nome: string | null; prazo_data: string | null; atrasada: boolean | null }[] }) {
  return <>
    <SheetHeader className="border-b px-4 pb-4 pt-5 pr-12 text-left sm:px-6">
      <SheetTitle>Garantia {caso.origem_id_externo} → {caso.reposicao_id_externo}</SheetTitle>
      <SheetDescription>{caso.cliente_nome ?? "—"} · {VARIACAO[caso.variacao]}</SheetDescription>
    </SheetHeader>
    <div className="space-y-5 px-4 py-4 sm:px-6">
      <CartaoCaso caso={caso} />
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">Tarefas abertas</h3>
        {!tarefas.length ? <p className="text-xs text-muted-foreground">{caso.status === "encerrado" ? "Caso encerrado." : "Nenhuma tarefa aberta: o sistema está vigiando o caso."}</p> : (
          <ul className="space-y-1 text-sm">
            {tarefas.map((t) => <li key={t.tarefa_id} className="flex flex-wrap items-center gap-2">
              <span>{t.passo_nome}</span><span className="text-xs text-muted-foreground">{t.area_nome}</span>
              <Badge variant={t.atrasada ? "destructive" : "secondary"} className="font-normal">prazo {fmtPrazoCurto(t.prazo_data)}</Badge>
            </li>)}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">Andamento do caso</h3>
        <AndamentoCaso caso={{ casoId: caso.id, tarefaId: tarefas[0]?.tarefa_id ?? null, garantiaCasoId: caso.id }} />
      </section>
    </div>
  </>;
}
