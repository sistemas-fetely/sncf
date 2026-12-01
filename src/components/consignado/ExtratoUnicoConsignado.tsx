import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePermissaoAcao } from "@/hooks/usePermissaoAcao";
import { NfParceiroDialog } from "./NfParceiroDialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2 } from "lucide-react";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { lerListaConsignado, totaisExtrato, saldosAcumulados, type ExtratoConsignado } from "./acordos";

const rotulos: Record<string, string> = { remessa: "Remessa", devolucao: "Devolução", bonificacao: "Bonificação", a_classificar: "A classificar", venda: "Venda", abatimento: "Abatimento", pagamento: "Pagamento" };

export function ExtratoUnicoConsignado({ parceiroId }: { parceiroId: string }) {
  const [filtro, setFiltro] = useState("todos");
  const [dialog, setDialog] = useState<{ stageId?: string } | null>(null);
  const { permitido } = usePermissaoAcao("acao.consignado_ciclo_fechar");
  const q = useQuery({
    queryKey: ["consignado-extrato-unico", parceiroId],
    queryFn: () => lerListaConsignado<ExtratoConsignado>((inicio, fim) => (supabase as any)
      .from("vw_consignado_extrato_parceiro").select("*").eq("parceiro_id", parceiroId)
      .order("data", { ascending: false, nullsFirst: false }).order("ref_id").order("tipo").range(inicio, fim)),
  });
  if (q.error) return <p role="alert" className="p-4 text-sm text-destructive">{q.error.message}</p>;
  if (q.isLoading) return <Loader2 className="m-6 h-5 w-5 animate-spin" />;
  const totais = totaisExtrato(q.data ?? []);
  const linhas = saldosAcumulados(q.data ?? []).filter(l => filtro === "todos" || l.tipo === filtro);
  const filtros = ["todos", "remessa", "venda", "devolucao", "bonificacao", "abatimento", "pagamento", "a_classificar"];
  return <section className="space-y-4">
    <div className="grid grid-cols-1 gap-4 border-y border-border bg-card p-4 sm:grid-cols-3">
      {[["Em mercadoria no parceiro", totais.mercadoria], ["A receber", totais.aReceber], ["Exposição total", totais.exposicao]].map(([nome, valor]) => <div key={nome}><p className="text-xs text-muted-foreground">{nome}</p><p className="mt-1 text-xl tabular-nums text-foreground">{formatBRL(Number(valor))}</p></div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-display text-xl">Extrato do parceiro</h2><Button disabled={!permitido} onClick={() => setDialog({})}>Lançar NF do parceiro</Button></div>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por tipo">{filtros.map(f => <Button key={f} size="sm" variant={filtro === f ? "default" : "outline"} aria-pressed={filtro === f} onClick={() => setFiltro(f)}>{f === "todos" ? "Todos" : rotulos[f]}</Button>)}</div>
    <div className="border-y border-border bg-card">
      {!linhas.length ? <p className="p-6 text-center text-sm text-muted-foreground">Sem lançamentos.</p> : <Table className="table-fixed w-full">
        <TableHeader><TableRow><TableHead className="w-24">Data</TableHead><TableHead className="w-28">Tipo</TableHead><TableHead>Documento</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Mercadoria</TableHead><TableHead className="text-right">A receber</TableHead><TableHead className="text-right">Saldo mercadoria</TableHead><TableHead className="text-right">Saldo a receber</TableHead></TableRow></TableHeader>
        <TableBody>{linhas.map((l, i) => <TableRow key={`${l.ref_id}-${l.tipo}-${i}`} className="consignado-extrato-linha">
          <TableCell data-label="Data" className="text-xs">{formatDateBR(l.data)}</TableCell>
          <TableCell data-label="Tipo"><Badge variant="outline" className={l.tipo === "a_classificar" ? "border-warning/40 bg-warning/10 text-warning-strong whitespace-normal" : l.tipo === "bonificacao" ? "border-consignado-bonificacao/40 bg-consignado-bonificacao/10 text-consignado-bonificacao whitespace-normal" : l.tipo === "pagamento" || l.tipo === "abatimento" ? "border-success/40 text-success" : ""}>{rotulos[l.tipo] ?? l.tipo}</Badge>{l.tipo === "a_classificar" && <Button size="sm" variant="link" className="h-auto p-0" disabled={!permitido} onClick={() => setDialog({ stageId: l.ref_id })}>Classificar</Button>}</TableCell>
          <TableCell data-label="Documento" className="break-words text-xs">{l.documento ?? "—"}</TableCell>
          <TableCell data-label="Descrição" className="break-words text-xs">{l.descricao ?? "—"}</TableCell>
          <TableCell data-label="Mercadoria" className="text-right text-xs tabular-nums">{formatBRL(l.mercadoria)}</TableCell>
          <TableCell data-label="A receber" className="text-right text-xs tabular-nums">{formatBRL(l.a_receber)}</TableCell>
          <TableCell data-label="Saldo mercadoria" className="text-right text-xs tabular-nums">{formatBRL(l.saldo_mercadoria)}</TableCell>
          <TableCell data-label="Saldo a receber" className="text-right text-xs tabular-nums">{formatBRL(l.saldo_a_receber)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>}
    </div>
    {dialog && <NfParceiroDialog parceiroId={parceiroId} stageInicial={dialog.stageId} fechar={() => setDialog(null)} />}
    <style>{`@media(max-width:640px){.consignado-extrato-linha{display:grid;grid-template-columns:1fr 1fr;padding:8px}.consignado-extrato-linha td{display:block;text-align:left;width:auto}.consignado-extrato-linha td:before{content:attr(data-label);display:block;font-size:10px;opacity:.7}.consignado-extrato-linha td:nth-child(4){grid-column:1/-1}.consignado-extrato-linha~tr{border-top-width:1px}table:has(.consignado-extrato-linha) thead{display:none}table:has(.consignado-extrato-linha),table:has(.consignado-extrato-linha) tbody{display:block}}`}</style>
  </section>;
}