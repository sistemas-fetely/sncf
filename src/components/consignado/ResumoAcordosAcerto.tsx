import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { formatBRL } from "@/lib/format-currency";
import { abatimentoPrevisto, lerAcordos, valoresAcertoAcordo } from "./acordos";

export function ResumoAcordosAcerto({ parceiroId, venda, status, abatido }: { parceiroId: string; venda: number | null; status: string | null; abatido: number | null }) {
  const q = useQuery({ queryKey: ["consignado-acordos-saldo", parceiroId], queryFn: () => lerAcordos(parceiroId), enabled: status === "rascunho" });
  if (status === "rascunho" && q.error) return <p role="alert" className="text-sm text-destructive">{q.error.message}</p>;
  if (status === "rascunho" && q.isLoading) return <Loader2 className="h-4 w-4 animate-spin" />;
  const valores = valoresAcertoAcordo(venda, status === "rascunho" ? abatimentoPrevisto(q.data ?? []) : Number(abatido ?? 0));
  return <div className="flex flex-wrap gap-x-6 gap-y-2 border-y border-border py-3 text-sm tabular-nums">
    <p>{status === "rascunho" ? "Abatimento previsto de acordos" : "Abatimento de acordos"}: <strong>{formatBRL(valores.abatimento)}</strong></p>
    <p>{status === "rascunho" ? "A pagar previsto" : "A pagar"}: <strong>{formatBRL(valores.aPagar)}</strong></p>
  </div>;
}