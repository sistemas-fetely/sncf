import { ImageOff } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";

export function MiniaturaProduto({ url, nome, variante }: { url?: string | null; nome?: string | null; variante?: "compacta" }) {
  if (variante === "compacta") {
    if (!url) return <span className="block h-9 w-9 shrink-0 rounded bg-muted/30" aria-label="Sem foto" />;
    return <HoverCard><HoverCardTrigger asChild>
      <button type="button" className="h-9 w-9 shrink-0 overflow-hidden rounded border" aria-label={`Ver foto de ${nome ?? "produto"}`} onClick={(event) => event.stopPropagation()}>
        <img src={url} alt={nome ?? ""} loading="lazy" className="h-full w-full object-cover" />
      </button>
    </HoverCardTrigger><HoverCardContent className="w-80 p-2" side="right">
      <img src={url} alt={nome ?? ""} className="w-full rounded object-contain" />
      {nome && <p className="mt-1 text-xs text-muted-foreground">{nome}</p>}
    </HoverCardContent></HoverCard>;
  }
  if (!url) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border bg-muted text-muted-foreground" aria-label="Sem foto">
        <ImageOff className="h-4 w-4" />
      </div>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="h-10 w-10 shrink-0 overflow-hidden rounded border" aria-label={`Ver foto de ${nome ?? "produto"}`}>
          <img src={url} alt={nome ?? ""} loading="lazy" className="h-full w-full object-cover" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2" side="right">
        <img src={url} alt={nome ?? ""} className="w-full rounded object-contain" />
        {nome && <p className="mt-1 text-xs text-muted-foreground">{nome}</p>}
      </PopoverContent>
    </Popover>
  );
}
