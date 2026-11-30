import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2 } from "lucide-react";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { lerListaConsignado, totaisExtrato, type ExtratoConsignado } from "./acordos";

const rotulos: Record<string, string> = { remessa: "Remessa", devolucao: "Devolução", venda: "Venda", abatimento: "Abatimento", pagamento: "Pagamento" };

export function ExtratoUnicoConsignado({ parceiroId }: { parceiroId: string }) {
  const q = useQuery({
    queryKey: ["consignado-extrato-unico", parceiroId],
    queryFn: () => lerListaConsignado<ExtratoConsignado>((inicio, fim) => (supabase as any)
      .from("vw_consignado_extrato_parceiro").select("*").eq("parceiro_id", parceiroId)
      .order("data", { ascending: false, nullsFirst: false }).order("ref_id").order("tipo").range(inicio, fim)),
  });
  if (q.error) return <p role="alert" className="p-4 text-sm text-destructive">{q.error.message}</p>;
  if (q.isLoading) return <Loader2 className="m-6 h-5 w-5 animate-spin" />;
  const totais = totaisExtrato(q.data ?? []);
  return <section className="space-y-4">
    <div className="grid grid-cols-1 gap-4 border-y border-border bg-card p-4 sm:grid-cols-3">
      {[["Em mercadoria no parceiro", totais.mercadoria], ["A receber", totais.aReceber], ["Exposição total", totais.exposicao]].map(([nome, valor]) => <div key={nome}><p className="text-xs text-muted-foreground">{nome}</p><p className="mt-1 text-xl tabular-nums text-foreground">{formatBRL(Number(valor))}</p></div>)}
    </div>
    <h2 className="font-display text-xl">Extrato do parceiro</h2>
    <div className="border-y border-border bg-card">
      {!q.data?.length ? <p className="p-6 text-center text-sm text-muted-foreground">Sem lançamentos.</p> : <Table className="table-fixed w-full">
        <TableHeader><TableRow><TableHead className="w-24">Data</TableHead><TableHead className="w-28">Tipo</TableHead><TableHead>Documento</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Mercadoria</TableHead><TableHead className="text-right">A receber</TableHead></TableRow></TableHeader>
        <TableBody>{q.data.map((l, i) => <TableRow key={`${l.ref_id}-${l.tipo}-${i}`} className="consignado-extrato-linha">
          <TableCell data-label="Data" className="text-xs">{formatDateBR(l.data)}</TableCell>
          <TableCell data-label="Tipo"><Badge variant="outline" className={l.tipo === "pagamento" || l.tipo === "abatimento" ? "border-success/40 text-success" : ""}>{rotulos[l.tipo] ?? l.tipo}</Badge></TableCell>
          <TableCell data-label="Documento" className="break-words text-xs">{l.documento ?? "—"}</TableCell>
          <TableCell data-label="Descrição" className="break-words text-xs">{l.descricao ?? "—"}</TableCell>
          <TableCell data-label="Mercadoria" className="text-right text-xs tabular-nums">{formatBRL(l.mercadoria)}</TableCell>
          <TableCell data-label="A receber" className="text-right text-xs tabular-nums">{formatBRL(l.a_receber)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>}
    </div>
    <style>{`@media(max-width:640px){.consignado-extrato-linha{display:grid;grid-template-columns:1fr 1fr;padding:8px}.consignado-extrato-linha td{display:block;text-align:left;width:auto}.consignado-extrato-linha td:before{content:attr(data-label);display:block;font-size:10px;opacity:.7}.consignado-extrato-linha td:nth-child(4){grid-column:1/-1}.consignado-extrato-linha~tr{border-top-width:1px}table:has(.consignado-extrato-linha) thead{display:none}table:has(.consignado-extrato-linha),table:has(.consignado-extrato-linha) tbody{display:block}}`}</style>
  </section>;
}