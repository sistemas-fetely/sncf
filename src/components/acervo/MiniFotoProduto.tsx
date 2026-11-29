// MiniFoto compartilhada: Mesa do Produto e Destinos › Mercado Livre (29/11/2026).
import { useState } from "react";
import { ImageOff } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const FOTO_ORIGEM: Record<string, { rotulo: string; tooltip: string; borda: string; opaco: boolean }> = {
  // 'propria' é a base própria do SNCF (produto_foto) — a fonte mais confiável:
  // identifica o produto, não a cor nem a coleção. Sem marca nenhuma.
  propria: { rotulo: "Foto do produto (base própria)", tooltip: "foto do produto — base própria", borda: "border-border", opaco: false },
  produto: { rotulo: "Foto do produto", tooltip: "foto do produto", borda: "border-border", opaco: false },
  produto_shopify: { rotulo: "Foto principal (Shopify)", tooltip: "foto principal do produto — pode não ser desta cor", borda: "border-border", opaco: false },
  cor: { rotulo: "Foto da cor", tooltip: "foto da coleção nesta cor — não é do produto", borda: "border-dashed border-muted-foreground/60", opaco: false },
  colecao: { rotulo: "Foto da coleção", tooltip: "foto genérica da coleção", borda: "border-dashed border-muted-foreground/60", opaco: true },
};
export const rotuloFotoOrigem = (o: string | null | undefined) => (o && FOTO_ORIGEM[o]?.rotulo) ?? (o ?? "Sem foto");

export function MiniFoto({ url, origem, nome, onAmpliar }: { url: string | null; origem: string | null; nome: string; onAmpliar: (url: string, nome: string) => void }) {
  const [quebrada, setQuebrada] = useState(false);
  if (!url || quebrada) return <Tooltip><TooltipTrigger asChild><span className="flex h-9 w-9 items-center justify-center rounded border border-dashed border-border text-muted-foreground/50" aria-label="Sem foto"><ImageOff className="h-4 w-4" /></span></TooltipTrigger><TooltipContent>sem foto</TooltipContent></Tooltip>;
  const o = (origem && FOTO_ORIGEM[origem]) || null;
  const botao = <button type="button" onClick={() => onAmpliar(url, nome)} aria-label={`Ampliar foto de ${nome}`} className={cn("block h-9 w-9 overflow-hidden rounded border", o ? o.borda : "border-border")}><img src={url} alt={nome} loading="lazy" onError={() => setQuebrada(true)} className={cn("h-full w-full object-cover", o?.opaco && "opacity-70")} /></button>;
  return <Tooltip><TooltipTrigger asChild>{botao}</TooltipTrigger><TooltipContent>{o ? o.tooltip : `origem: ${origem}`}</TooltipContent></Tooltip>;
}

