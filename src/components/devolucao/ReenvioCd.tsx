import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CodProduto } from "@/components/produto/CodProduto";
import { formatError } from "@/lib/format-error";
import { chamarEdge } from "@/lib/pedidos/edgePagamento";
import { podeEditarEnderecoReenvio } from "@/lib/devolucao/reenvio";
import { Loader2, Trash2 } from "lucide-react";

type InfoCd = { centro: string | null; centros: { codigo: string; nome: string }[]; saldo: { sku: string; quantidade: number; disponivel: number }[]; nf_status: string | null; encerrada: boolean; descarte_em_andamento: boolean };
const sb = supabase as any;

export function ReenvioCd({ id, ocupado, onCentro, executar }: {
  id: string; ocupado: boolean; onCentro: (centro: string) => void;
  executar: (chave: string, fn: () => Promise<unknown>, sucesso: string) => Promise<boolean>;
}) {
  const info = useQuery({
    queryKey: ["fn_devolucao_reenvio_cd_info", id],
    queryFn: async (): Promise<InfoCd> => {
      const { data, error } = await sb.rpc("fn_devolucao_reenvio_cd_info", { p_devolucao_id: id });
      if (error) throw error;
      if (data?.ok === false) throw new Error(data.erro);
      return data;
    },
  });
  useEffect(() => { onCentro(info.data?.centro ?? ""); }, [info.data?.centro, id, onCentro]);
  const d = info.data;
  const bloqueado = ocupado || !d || d.encerrada || d.descarte_em_andamento || !podeEditarEnderecoReenvio(d.nf_status);
  const escolher = async (centro: string) => {
    await executar("cd", async () => {
      const { data, error } = await sb.rpc("fn_devolucao_reenvio_escolher_cd", { p_devolucao_id: id, p_centro: centro });
      if (error) throw error;
      if (data?.ok === false) throw new Error(data.erro);
    }, "CD do reenvio salvo.");
  };
  return <div className="space-y-2 border-t pt-2">
    <div className="grid min-w-0 gap-2">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`reenvio-cd-${id}`} className="text-xs">CD do reenvio</Label>
        <Select value={d?.centro ?? ""} disabled={bloqueado} onValueChange={(centro) => void escolher(centro)}>
          <SelectTrigger id={`reenvio-cd-${id}`} aria-label="CD do reenvio" className="h-8"><SelectValue placeholder={info.isLoading ? "Carregando…" : "Escolha o CD"} /></SelectTrigger>
          <SelectContent>{(d?.centros ?? []).map(cd => <SelectItem key={cd.codigo} value={cd.codigo}>{cd.nome}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {d?.nf_status === "rascunho" && !d.encerrada && <Button size="sm" variant="outline" className="h-auto min-h-8 justify-self-start whitespace-normal text-left" disabled={ocupado || d.descarte_em_andamento}
        onClick={() => void executar("descarte", () => chamarEdge("refaturar-gerar-nf-substituta", { devolucao_id: id, acao: "descartar" }), "Rascunho descartado — escolha o CD e gere a NF novamente.")}>
        {ocupado ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Trash2 className="mr-1 h-3 w-3" />}Descartar rascunho para trocar CD
      </Button>}
    </div>
    {info.isError && <div className="text-xs text-destructive" role="alert">{formatError(info.error)}</div>}
    {d?.nf_status === "autorizada" && <div className="text-xs text-muted-foreground">NF autorizada — CD não pode ser trocado.</div>}
    {d?.descarte_em_andamento && <div className="text-xs text-muted-foreground">Descarte em andamento.</div>}
    {!!d?.saldo?.length && <div className="space-y-1 text-xs">
      <div className="text-muted-foreground">Saldo disponível no CD · informativo</div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">{d.saldo.map(item => <div key={item.sku} className={item.disponivel < item.quantidade ? "flex items-center gap-1 text-warning" : "flex items-center gap-1 text-muted-foreground"}>
        <CodProduto chave={item.sku} variant="compacto" /><span>{item.disponivel} disponíveis · reenvio {item.quantidade}</span>
      </div>)}</div>
    </div>}
  </div>;
}