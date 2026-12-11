import { useState } from "react";
import { AlertTriangle, Loader2, Search } from "lucide-react";
import { useEstadoTela } from "@/lib/navegacao";
import { useCorridaEntregas } from "@/hooks/logistica/useCorridaEntregas";
import { aguardandoDemais, buscarEntregas, emAndamento, totaisEntregues, type EntregaCorrida } from "@/lib/logistica/corridaPainel";
import { brl, isoDiasAtras } from "@/lib/logistica/formato";
import { cn } from "@/lib/utils";
import { formatError } from "@/lib/format-error";
import { KpiPill } from "@/components/shared/KpiPill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RemessaDetalheDrawer } from "./RemessaDetalheDrawer";

const PERIODOS = [{ v: 30, l: "30 dias" }, { v: 90, l: "90 dias" }, { v: 180, l: "180 dias" }, { v: 0, l: "Tudo" }];
const DATA_SP = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dt = (v: string | null) => { if (!v) return "—"; const d = new Date(v); return Number.isNaN(d.getTime()) ? v : DATA_SP.format(d); };
const diaSp = (v: string | null) => (v ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(v)) : "");
const cor = (v: number) => (v < 0 ? "text-destructive" : v > 0 ? "text-success" : undefined);
const NUM = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Entregas de transportadora paga por corrida (perfil relatorio_corridas). */
export function EntregasCorridas({ transportadoraId }: { transportadoraId: string }) {
  const [nav, setNav] = useEstadoTela({ sub: "andamento", busca: "", detalhe: "" }, { prefixo: "cor", replaceKeys: ["busca"] });
  const sub = nav.sub === "periodo" ? "periodo" : "andamento";
  const q = useCorridaEntregas(transportadoraId);
  const [tentando, setTentando] = useState(false);
  const linhas = buscarEntregas(q.data ?? [], nav.busca);
  const abrir = (r: EntregaCorrida) => setNav({ detalhe: r.pedido_id });

  let corpo: React.ReactNode;
  if (q.isLoading) corpo = <div className="flex items-center justify-center py-12 text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Carregando entregas…</div>;
  else if (q.error) corpo = <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-6">
    <div className="flex items-center gap-2 font-medium text-destructive"><AlertTriangle className="h-4 w-4" />Não foi possível carregar as entregas</div>
    <p className="text-sm">{formatError(q.error)}</p>
    <Button size="sm" variant="outline" disabled={tentando} onClick={async () => { setTentando(true); try { await q.refetch(); } finally { setTentando(false); } }}>Tentar de novo</Button>
  </div>;

  return <div className="space-y-3">
    <Tabs value={sub} onValueChange={(v) => setNav({ sub: v })}>
      <div className="min-w-0 overflow-x-auto"><TabsList className="w-max">
        <TabsTrigger value="andamento">Em andamento</TabsTrigger>
        <TabsTrigger value="periodo">Período</TabsTrigger>
      </TabsList></div>
      <div className="relative mt-3 min-w-0">
        <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder="Buscar pedido ou cliente…" value={nav.busca} onChange={(e) => setNav({ busca: e.target.value })} className="pl-8" />
      </div>
      <TabsContent value="andamento" className="mt-3">{corpo ?? <Andamento linhas={linhas.filter(emAndamento)} abrir={abrir} />}</TabsContent>
      <TabsContent value="periodo" className="mt-3">{corpo ?? <Periodo linhas={linhas.filter((r) => r.situacao === "entregue")} abrir={abrir} />}</TabsContent>
    </Tabs>
    <RemessaDetalheDrawer pedidoId={nav.detalhe || null} onClose={() => setNav({ detalhe: "" })} />
  </div>;
}

function Andamento({ linhas, abrir }: { linhas: EntregaCorrida[]; abrir: (r: EntregaCorrida) => void }) {
  const aguardando = linhas.filter((r) => r.situacao === "aguardando_relatorio").length;
  const ordenadas = [...linhas].sort((a, b) => (b.saiu_em ?? "").localeCompare(a.saiu_em ?? ""));
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <KpiPill label="Aguardando relatório" count={aguardando} color="gray" active={false} />
      <KpiPill label="Em entrega" count={linhas.length - aguardando} color="blue" active={false} />
    </div>
    {!ordenadas.length ? <div className="py-10 text-center text-sm text-muted-foreground">Nenhuma entrega em andamento.</div>
      : <div className="overflow-x-auto rounded-lg border bg-card"><Table className="text-xs">
        <TableHeader><TableRow>
          <TableHead>Pedido</TableHead><TableHead>Cliente</TableHead><TableHead>Saiu em</TableHead><TableHead>Referência</TableHead>
          <TableHead className="text-right">Cobrado</TableHead><TableHead>Situação</TableHead>
        </TableRow></TableHeader>
        <TableBody>{ordenadas.map((r) => {
          const alerta = aguardandoDemais(r);
          return <TableRow key={r.pedido_id} className="cursor-pointer" onClick={() => abrir(r)}>
            <TableCell className="whitespace-nowrap font-medium">{r.id_externo ?? "—"}</TableCell>
            <TableCell className="max-w-44 truncate" title={r.cliente ?? undefined}>{r.cliente ?? "—"}</TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">{dt(r.saiu_em)}</TableCell>
            <TableCell className="max-w-44 truncate" title={r.referencias ?? undefined}>{r.referencias ?? "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{brl(r.cobrado)}</TableCell>
            <TableCell>{r.situacao === "aguardando_relatorio"
              ? <Badge variant="outline" className={cn("whitespace-nowrap text-[10px]", alerta ? "border-warning/40 bg-warning/10 text-warning" : "border-border")}
                  title={alerta ? "Sem corrida no relatório: confira se saiu por esta transportadora" : undefined}>Aguardando relatório (D-1)</Badge>
              : <Badge variant="outline" className="whitespace-nowrap text-[10px] border-info/40 bg-info/10 text-info">Em entrega</Badge>}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table></div>}
  </div>;
}

function Periodo({ linhas, abrir }: { linhas: EntregaCorrida[]; abrir: (r: EntregaCorrida) => void }) {
  const [nav, setNav] = useEstadoTela({ dias: 90 }, { prefixo: "corp" });
  const dias = Number(nav.dias);
  const de = dias ? isoDiasAtras(dias) : null;
  const filtradas = linhas.filter((r) => !de || diaSp(r.entregue_em) >= de).sort((a, b) => (b.entregue_em ?? "").localeCompare(a.entregue_em ?? ""));
  const t = totaisEntregues(filtradas);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-1.5">
      {PERIODOS.map((p) => <Button key={p.v} variant="outline" onClick={() => setNav({ dias: p.v })}
        className={cn("h-auto rounded-full px-3 py-1 text-xs border transition", dias === p.v ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted border-border")}>{p.l}</Button>)}
    </div>
    {!filtradas.length ? <div className="py-10 text-center text-sm text-muted-foreground">Nenhuma entrega no período.</div>
      : <div className="overflow-x-auto rounded-lg border bg-card"><Table className="text-xs">
        <TableHeader><TableRow>
          <TableHead>Pedido</TableHead><TableHead>Cliente</TableHead><TableHead>Saiu em</TableHead><TableHead>Entregue em</TableHead>
          <TableHead>Veículo</TableHead><TableHead className="text-right">Km</TableHead><TableHead className="text-right">Corridas</TableHead>
          <TableHead className="text-right">Cobrado</TableHead><TableHead className="text-right">Pago</TableHead><TableHead className="text-right">Troca</TableHead><TableHead className="text-right">Diferença</TableHead>
        </TableRow></TableHeader>
        <TableBody>{filtradas.map((r) => <TableRow key={r.pedido_id} className="cursor-pointer" onClick={() => abrir(r)}>
          <TableCell className="whitespace-nowrap font-medium">{r.id_externo ?? "—"}</TableCell>
          <TableCell className="max-w-44 truncate" title={r.cliente ?? undefined}>{r.cliente ?? "—"}</TableCell>
          <TableCell className="whitespace-nowrap tabular-nums">{dt(r.saiu_em)}</TableCell>
          <TableCell className="whitespace-nowrap tabular-nums">{dt(r.entregue_em)}</TableCell>
          <TableCell>{r.veiculo ?? "—"}</TableCell>
          <TableCell className="text-right tabular-nums">{r.km == null ? "—" : NUM.format(Number(r.km))}</TableCell>
          <TableCell className="text-right tabular-nums">{r.corridas}</TableCell>
          <TableCell className="text-right tabular-nums">{brl(r.cobrado)}</TableCell>
          <TableCell className="text-right tabular-nums">{brl(r.pago_entrega)}</TableCell>
          <TableCell className="text-right tabular-nums">{Number(r.pago_troca ?? 0) > 0 ? brl(r.pago_troca) : ""}</TableCell>
          <TableCell className={cn("text-right tabular-nums", cor(Number(r.diferenca ?? 0)))}>{brl(r.diferenca)}</TableCell>
        </TableRow>)}</TableBody>
        <TableFooter><TableRow>
          <TableCell colSpan={7} className="font-medium">Total ({filtradas.length})</TableCell>
          <TableCell className="text-right tabular-nums">{brl(t.cobrado)}</TableCell>
          <TableCell className="text-right tabular-nums">{brl(t.pago)}</TableCell>
          <TableCell className="text-right tabular-nums">{t.troca > 0 ? brl(t.troca) : ""}</TableCell>
          <TableCell className={cn("text-right tabular-nums font-medium", cor(t.diferenca))}>{brl(t.diferenca)}</TableCell>
        </TableRow></TableFooter>
      </Table></div>}
  </div>;
}
