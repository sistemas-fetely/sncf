import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Indicador } from "@/components/shared/Indicador";
import { cn } from "@/lib/utils";
import { formatError } from "@/lib/format-error";
import { brl } from "@/lib/logistica/formato";
import { useCorridaPainel } from "@/hooks/logistica/useCorridaEntregas";
import { agregarVeiculos, inicioPeriodo, resumoPeriodo, type PeriodoPainel } from "@/lib/logistica/corridaPainel";

const PERIODOS: { v: PeriodoPainel; l: string }[] = [
  { v: "3m", l: "3 meses" }, { v: "6m", l: "6 meses" }, { v: "12m", l: "12 meses" }, { v: "ano", l: "Ano" },
];
const NUM = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const km = (v: number | null | undefined) => (v == null ? "—" : `${NUM.format(Number(v))} km`);
const mesBr = (m: string) => { const [a, mm] = m.split("-"); return `${mm}/${a}`; };
const cor = (v: number) => (v < 0 ? "text-destructive" : v > 0 ? "text-success" : undefined);

/** Painel de transportadora paga por corrida (perfil relatorio_corridas). */
export function PainelCorridas({ transportadoraId }: { transportadoraId: string }) {
  const [periodo, setPeriodo] = useState<PeriodoPainel>("6m");
  const de = inicioPeriodo(periodo);
  const { data, isLoading, error, refetch } = useCorridaPainel(transportadoraId, de);

  const cabecalho = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium">Resultado das corridas</h3>
      <div className="flex flex-wrap gap-1.5">
        {PERIODOS.map((p) => (
          <Button variant="outline" key={p.v} onClick={() => setPeriodo(p.v)}
            className={cn("h-auto rounded-full px-3 py-1 text-xs border transition",
              periodo === p.v ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted border-border")}>
            {p.l}
          </Button>
        ))}
      </div>
    </div>
  );

  if (isLoading) return <div className="space-y-4">{cabecalho}<div className="flex items-center justify-center py-12 text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Carregando corridas…</div></div>;
  if (error || !data) {
    return <div className="space-y-4">{cabecalho}
      <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-6">
        <div className="flex items-center gap-2 font-medium text-destructive"><AlertTriangle className="h-4 w-4" />Não foi possível carregar o painel</div>
        <p className="text-sm">{error ? formatError(error) : "Painel voltou vazio do banco."}</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar de novo</Button>
      </div></div>;
  }
  if (!data.meses.length) {
    return <div className="space-y-4">{cabecalho}<div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">Nenhuma corrida no período. Importe o relatório em Custos & Faturas.</div></div>;
  }

  const r = resumoPeriodo(data.meses);
  const pct = (v: number | null | undefined, casas: number) => v == null ? "—" : `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
  const veiculos = agregarVeiculos(data.veiculos, de);
  return (
    <div className="space-y-4">
      {cabecalho}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        <Indicador titulo="Custo total" valor={brl(r.custo)} />
        <Indicador titulo="Corridas" valor={r.corridas} />
        <Indicador titulo="Km rodados" valor={km(r.km)} />
        <Indicador titulo="Custo por km" valor={r.custoKm == null ? "—" : brl(r.custoKm)} />
        <Indicador titulo="Pedidos entregues" valor={r.pedidos} />
        <Indicador titulo="Pago médio por pedido" valor={r.pagoMedio == null ? "—" : brl(r.pagoMedio)} />
        <Indicador titulo="Cobrado médio por pedido" valor={r.cobradoMedio == null ? "—" : brl(r.cobradoMedio)} />
        <div className="min-w-0 rounded-lg border bg-card p-3">
          <div className="text-xs text-muted-foreground">Resultado</div>
          <div className={cn("text-xl font-medium tabular-nums", cor(r.resultado))}>{brl(r.resultado)}</div>
          <div className="text-xs text-muted-foreground">cobrado − custo total</div>
        </div>
        <Indicador titulo="Recuperação" valor={pct(r.recuperacaoPct, 1)} subtexto="frete cobrado ÷ pago em entregas" />
        <Indicador titulo="Frete sobre a venda" valor={pct(r.freteSobreVendaPct, 2)} subtexto="pago em entregas ÷ venda dos pedidos" />
        <Indicador titulo="Peso do subsídio" valor={pct(r.subsidioSobreVendaPct, 2)} subtexto={`frete cobrado = ${pct(r.freteCobradoSobreVendaPct, 2)} da venda`} />
      </div>
      {r.aClassificar > 0 && (
        <p className="text-xs text-muted-foreground">{r.aClassificar} corridas ({brl(r.custoAClassificar)}) ainda sem pedido ficam fora dos percentuais</p>
      )}

      <section className="space-y-2">
        <h4 className="text-sm font-medium">Mês a mês</h4>
        <div className="overflow-x-auto rounded-lg border bg-card"><Table className="text-xs">
          <TableHeader><TableRow>
            {["Mês", "Corridas", "Km", "Custo/km", "Pedidos", "Cobrado", "Pago em entregas", "Margem das entregas", "Recuperação", "Frete/venda", "Trocas/reenvios", "Internas", "A classificar", "Resultado"].map((h, i) =>
              <TableHead key={h} className={cn(i > 0 && "text-right")}>{h}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{data.meses.map((m) => (
            <TableRow key={m.mes}>
              <TableCell className="font-medium">{mesBr(m.mes)}</TableCell>
              <TableCell className="text-right tabular-nums">{m.corridas}</TableCell>
              <TableCell className="text-right tabular-nums">{km(m.km_total)}</TableCell>
              <TableCell className="text-right tabular-nums">{m.km_total ? brl(Number(m.custo_total) / Number(m.km_total)) : "—"}</TableCell>
              <TableCell className="text-right tabular-nums">{m.pedidos}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(m.cobrado)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(m.pago_entregas)}</TableCell>
              <TableCell className={cn("text-right tabular-nums", cor(Number(m.margem_entregas)))}>{brl(m.margem_entregas)}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(m.recuperacao_pct, 1)}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(m.frete_sobre_venda_pct, 2)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(m.custo_trocas)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(m.custo_internas)}</TableCell>
              <TableCell className="text-right tabular-nums">{m.corridas_a_classificar > 0
                ? <span className="text-warning" title="Corridas ainda sem pedido: vincule em Custos & Faturas">{m.corridas_a_classificar} corridas · {brl(m.custo_a_classificar)}</span>
                : "—"}</TableCell>
              <TableCell className={cn("text-right tabular-nums font-medium", cor(Number(m.resultado)))}>{brl(m.resultado)}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table></div>
      </section>

      <section className="space-y-2">
        <h4 className="text-sm font-medium">Por veículo</h4>
        <div className="overflow-x-auto rounded-lg border bg-card"><Table className="text-xs">
          <TableHeader><TableRow>
            <TableHead>Veículo</TableHead><TableHead className="text-right">Corridas</TableHead><TableHead className="text-right">Km</TableHead>
            <TableHead className="text-right">Custo</TableHead><TableHead className="text-right">R$/km</TableHead>
          </TableRow></TableHeader>
          <TableBody>{veiculos.map((v) => (
            <TableRow key={v.veiculo}>
              <TableCell className="font-medium">{v.veiculo}</TableCell>
              <TableCell className="text-right tabular-nums">{v.corridas}</TableCell>
              <TableCell className="text-right tabular-nums">{km(v.km)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(v.custo)}</TableCell>
              <TableCell className="text-right tabular-nums">{v.porKm == null ? "—" : brl(v.porKm)}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table></div>
      </section>
    </div>
  );
}
