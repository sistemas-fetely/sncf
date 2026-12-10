import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FINALIDADES_CLONE } from "@/lib/pedidos/finalidadeClone";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";

/** VD-CLONAR-PEDIDO: abre o Novo pedido VD pré-preenchido a partir deste pedido (qualquer estágio). */
export function BotaoClonarVD({ pedidoId, size = "sm" }: { pedidoId: string | null | undefined; size?: "sm" | "default" }) {
  const navigate = useNavigate();
  const [aberto, setAberto] = useState(false);
  const pode = usePermissaoAcaoOuSuperAdmin("acao.pedido_clonar_vd");
  if (!pedidoId || !pode.permitido) return null;
  return (
    <>
      <Button size={size} variant="outline" onClick={() => setAberto(true)}>
        <Copy className="mr-1 h-3.5 w-3.5" />Clonar como Venda Direta
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Para que é este clone?</DialogTitle>
            <DialogDescription>A escolha define o pagamento e os motivos aceitos no novo pedido.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {FINALIDADES_CLONE.map((f) => (
              <button key={f.valor} type="button"
                className="rounded-md border p-3 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => { setAberto(false); navigate(`/pedidos/venda-direta/novo?clonar=${pedidoId}&finalidade=${f.valor}`); }}>
                <span className="block font-medium">{f.titulo}</span>
                <span className="block text-xs text-muted-foreground">{f.detalhe}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface PedidoRef { id: string; id_externo: string | null }

/** "Clonado de X" (pedido_origem_id) e "Clones: …" (pedidos que apontam para este). */
export function VinculoClonePedido({ pedidoId }: { pedidoId: string | null | undefined }) {
  const q = useQuery({
    queryKey: ["pedido-clones", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      const { data: p, error } = await supabase.from("pedidos").select("pedido_origem_id").eq("id", pedidoId as string).maybeSingle();
      if (error) throw error;
      const [orig, clones] = await Promise.all([
        p?.pedido_origem_id
          ? supabase.from("pedidos").select("id, id_externo").eq("id", p.pedido_origem_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        supabase.from("pedidos").select("id, id_externo").eq("pedido_origem_id", pedidoId as string).eq("origem", "venda_direta").order("id_externo"),
      ]);
      if (orig.error) throw orig.error;
      if (clones.error) throw clones.error;
      return { origem: (orig.data ?? null) as PedidoRef | null, clones: (clones.data ?? []) as PedidoRef[] };
    },
  });
  if (q.isError) return <p className="text-xs text-destructive">Vínculo de clone: {rawMessage(q.error)}</p>;
  const d = q.data;
  if (!d || (!d.origem && d.clones.length === 0)) return null;
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-2 text-sm">
      {d.origem && (
        <p>Clonado de <Link className="font-medium underline-offset-2 hover:underline" to={`/pedidos/${d.origem.id}`}>{d.origem.id_externo ?? "pedido de origem"}</Link></p>
      )}
      {d.clones.length > 0 && (
        <p>Clones:{" "}
          {d.clones.map((c, i) => (
            <span key={c.id}>{i > 0 && ", "}<Link className="font-medium underline-offset-2 hover:underline" to={`/pedidos/${c.id}`}>{c.id_externo ?? c.id}</Link></span>
          ))}
        </p>
      )}
    </div>
  );
}
