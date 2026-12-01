import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { PedidoB2cRow } from "@/hooks/vendas/useB2c";
import { alteracoesEnderecoXpm, enderecoXpmDaLinha, type CampoEnderecoXpm } from "@/lib/b2c-endereco-xpm";
import { formatError } from "@/lib/format-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const CAMPOS: { campo: CampoEnderecoXpm; rotulo: string; contador?: number }[] = [
  { campo: "logradouro", rotulo: "Logradouro", contador: 45 },
  { campo: "numero", rotulo: "Número", contador: 10 },
  { campo: "complemento", rotulo: "Complemento", contador: 45 },
  { campo: "bairro", rotulo: "Bairro", contador: 45 },
  { campo: "cep", rotulo: "CEP" },
  { campo: "cidade", rotulo: "Cidade" },
  { campo: "uf", rotulo: "UF" },
];

export function CorrigirEnderecoXpmDialog({ pedido, permitido, onFechar, atualizarFila }: {
  pedido: PedidoB2cRow; permitido: boolean; onFechar: () => void; atualizarFila: () => Promise<void>;
}) {
  const [original] = useState(() => enderecoXpmDaLinha(pedido));
  const [endereco, setEndereco] = useState(original);
  const [motivo, setMotivo] = useState("");
  const salvar = useMutation({
    mutationFn: async () => {
      if (!permitido || !pedido.pedido_id || !motivo.trim()) throw new Error("Sem permissão, pedido ou motivo para corrigir o endereço.");
      const { data, error } = await supabase.rpc("fn_b2c_corrigir_endereco_xpm", {
        p_pedido_id: pedido.pedido_id, p_endereco: alteracoesEnderecoXpm(original, endereco), p_motivo: motivo,
      });
      if (error) throw error;
      const resposta = data as { ok?: boolean; fila_devolvida?: number; avisos?: string[] } | null;
      if (!resposta?.ok) throw new Error("A correção não foi confirmada pelo banco.");
      return resposta;
    },
    onSuccess: async (resposta) => {
      toast.success("Endereço corrigido — pedido de volta na fila da XPM", {
        description: ["A fila da XPM roda a cada 10 minutos.", ...(resposta.avisos ?? [])].join(" · "),
      });
      onFechar();
      await atualizarFila();
    },
    onError: (erro) => toast.error(formatError(erro)),
  });
  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto && !salvar.isPending) onFechar(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Corrigir endereço — {pedido.order_name}</DialogTitle>
          <DialogDescription className="sr-only">Correção do endereço do pedido para a XPM</DialogDescription>
        </DialogHeader>
        <ul className="list-inside list-disc space-y-1 break-words rounded border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {pedido.bloqueio_motivo?.split(" · ").filter(Boolean).map((parte, i) => <li key={i}>{parte}</li>)}
        </ul>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {CAMPOS.map(({ campo, rotulo, contador }) => (
            <div key={campo} className={campo === "logradouro" ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`end-xpm-${campo}`}>{rotulo}</Label>
                {contador && <span className={`text-xs tabular-nums ${Array.from(endereco[campo]).length > contador ? "text-destructive" : "text-muted-foreground"}`}>{Array.from(endereco[campo]).length}/{contador}</span>}
              </div>
              <Input id={`end-xpm-${campo}`} value={endereco[campo]} disabled={salvar.isPending}
                onChange={(e) => setEndereco(anterior => ({ ...anterior, [campo]: e.target.value }))} />
            </div>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="motivo-end-xpm">Motivo (obrigatório)</Label>
          <Textarea id="motivo-end-xpm" value={motivo} disabled={salvar.isPending} rows={3}
            placeholder="Ex.: complemento abreviado — cliente mandou ponto de referência" onChange={(e) => setMotivo(e.target.value)} />
        </div>
        <p className="text-xs text-muted-foreground">Altera só o endereço deste pedido. O cadastro do cliente não muda.</p>
        <DialogFooter>
          <Button variant="outline" disabled={salvar.isPending} onClick={onFechar}>Cancelar</Button>
          <Button disabled={salvar.isPending || !permitido || !pedido.pedido_id || !motivo.trim()} onClick={() => salvar.mutate()}>
            {salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar e reenviar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}