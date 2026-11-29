import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Undo2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { agrupamentoKey, type HistoricoAgrupamento } from "./useAgrupamentoShopify";

interface Previa { ok: boolean; erro?: string; ja_desfeito?: boolean; pai?: { titulo: string; status: string; canais: number }; skus?: number }
interface Resultado { ok: boolean; status?: string; erro?: string; avisos?: string[]; faltam?: string[]; soltos?: { sku: string; product_id: string; reaproveitado: boolean }[] }

async function invocar(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("shopify-desfazer-agrupamento", { body });
  if (error) {
    let m = formatError(error);
    try { const c = await (error as { context?: Response }).context?.json(); if (c?.erro) m = c.erro; } catch { /* mantém */ }
    throw new Error(m);
  }
  if (!data) throw new Error("Resposta vazia do desfazer.");
  return data;
}

export function ShopifyDesfazerAgrupamento({ pai, permitido }: { pai: HistoricoAgrupamento; permitido: boolean }) {
  const qc = useQueryClient();
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [modo, setModo] = useState<"rascunho" | "ativo">("rascunho");
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const ler = useMutation({ mutationFn: async () => (await invocar({ agrupamento_id: pai.id, dry_run: true })) as Previa });
  const desfazer = useMutation({ mutationFn: async () => (await invocar({ agrupamento_id: pai.id, dry_run: false, modo })) as Resultado });
  const ativo = previa?.pai?.status === "ACTIVE";
  async function abrir() {
    setResultado(null); setModo("rascunho");
    try { const p = await ler.mutateAsync(); if (!p.ok) throw new Error(p.erro ?? "Leitura do produto-pai falhou."); setPrevia(p); }
    catch (e) { toast.error(formatError(e)); }
  }
  async function confirmar() {
    try {
      const r = await desfazer.mutateAsync(); setResultado(r); setPrevia(null);
      if (r.ok && r.status === "sucesso") toast.success("Agrupamento desfeito");
      else if (r.ok) toast.warning("Agrupamento desfeito com avisos");
      else toast.error(r.erro ?? "Desfazer não concluído.");
    } catch (e) { toast.error(formatError(e)); }
    finally { await qc.invalidateQueries({ queryKey: agrupamentoKey }); }
  }
  const motivo = !permitido ? "Requer permissão para cadastrar produto no Shopify" : !pai.id_externo ? "Agrupamento sem produto-pai no Shopify" : undefined;
  return <div className="space-y-2">
    <span title={motivo}><Button variant="outline" disabled={!!motivo || ler.isPending || desfazer.isPending} onClick={() => void abrir()}>{ler.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Undo2 className="mr-2 h-4 w-4" />}Desfazer agrupamento</Button></span>
    {resultado && !resultado.ok && <Alert variant="destructive"><AlertDescription><p>{resultado.erro}</p>{!!resultado.soltos?.length && <p className="mt-1">Já criados: {resultado.soltos.map((s) => s.sku).join(", ")}</p>}{!!resultado.faltam?.length && <p>Faltam: {resultado.faltam.join(", ")}</p>}</AlertDescription></Alert>}
    {resultado?.avisos?.map((a, i) => <Alert key={i}><AlertDescription>{a}</AlertDescription></Alert>)}
    <AlertDialog open={!!previa} onOpenChange={(v) => { if (!v && !desfazer.isPending) setPrevia(null); }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Desfazer agrupamento?</AlertDialogTitle>
        <AlertDialogDescription asChild><div className="space-y-2 text-sm">
          <p><strong>{previa?.pai?.titulo}</strong> · no Shopify: {ativo ? "Ativo" : previa?.pai?.status === "DRAFT" ? "Rascunho" : previa?.pai?.status} · {previa?.skus} SKUs</p>
          <p>Cada SKU vira um produto solto no Shopify (mesmo SKU, código de barras, preço e fotos). Depois que todos forem criados, o produto-pai é arquivado (não é apagado) e o agrupamento é encerrado no SNCF. O estoque é reenviado aos produtos novos.</p>
        </div></AlertDialogDescription></AlertDialogHeader>
      {ativo && <Alert variant="destructive"><AlertDescription className="space-y-3"><p className="font-medium">Este produto está à venda na loja. Ao desfazer, ele sai do ar.</p>
        <RadioGroup value={modo} onValueChange={(v) => setModo(v as "rascunho" | "ativo")}>
          <div className="flex items-center gap-2"><RadioGroupItem value="rascunho" id="dz-rascunho" /><Label htmlFor="dz-rascunho">Soltos nascem em Rascunho (padrão)</Label></div>
          <div className="flex items-center gap-2"><RadioGroupItem value="ativo" id="dz-ativo" /><Label htmlFor="dz-ativo">Soltos nascem Ativos (mesmos canais do pai)</Label></div>
        </RadioGroup></AlertDescription></Alert>}
      <AlertDialogFooter><AlertDialogCancel disabled={desfazer.isPending}>Cancelar</AlertDialogCancel><Button variant="destructive" disabled={desfazer.isPending} onClick={() => void confirmar()}>{desfazer.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Desfazer agrupamento</Button></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </div>;
}
