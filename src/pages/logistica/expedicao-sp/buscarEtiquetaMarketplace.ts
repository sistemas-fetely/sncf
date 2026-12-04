import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import type { EtiquetaMarketplace } from "@/lib/logistica/etiquetaMarketplace";

export async function buscarEtiquetaMarketplace(pedidoId: string, formato_preferido: "ZPL" | "PDF"): Promise<EtiquetaMarketplace> {
  const { data, error } = await supabase.functions.invoke<EtiquetaMarketplace>("bling-marketplace-sync", {
    body: { acao: "etiqueta_zpl", pedido_id: pedidoId, formato_preferido },
  });
  if (error) {
    const resposta = error.context instanceof Response ? await error.context.clone().json().catch(() => null) : null;
    throw new Error(resposta?.erro ?? resposta?.error ?? formatError(error));
  }
  if (!data?.ok) throw new Error(data?.erro ?? "Bling não retornou a etiqueta.");
  return data;
}
