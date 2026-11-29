// Gaveta "Anúncios no Mercado Livre — {cód.}" (29/11/2026): lista, só leitura, os anúncios
// do produto no espelho bling_anuncio via vw_ml_anuncio_gestao (sku; sem sku, cod_cadastro).
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Selo, type EstadoSelo } from "@/components/ui/selo";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDataHora } from "@/lib/data";
import { precoMlTexto } from "@/lib/acervo/mesaMl";
import { MiniFoto } from "@/components/acervo/MiniFotoProduto";

const ESTADOS: EstadoSelo[] = ["success", "warning", "destructive", "info", "muted"];
export const estadoSeloMl = (cor: string | null | undefined): EstadoSelo =>
  ESTADOS.includes(cor as EstadoSelo) ? (cor as EstadoSelo) : "muted";

type Anuncio = {
  id: number; titulo: string | null; anuncio_loja_id: string | null; url_ml: string | null;
  situacao: number | null; situacao_rotulo: string | null; situacao_cor: string | null;
  preco: number | null; preco_promocional: number | null; qtd_imagens: number | null; visto_em: string | null;
};

export function AnunciosMlGaveta({ produto, onFechar }: {
  produto: { sku: string; cod_cadastro: string | null; nome: string; foto_url: string | null; foto_origem: string | null } | null;
  onFechar: () => void;
}) {
  const q = useQuery({
    queryKey: ["ml-anuncios-produto", produto?.sku, produto?.cod_cadastro],
    enabled: !!produto,
    queryFn: async () => {
      let req = (supabase as any).from("vw_ml_anuncio_gestao")
        .select("id,titulo,anuncio_loja_id,url_ml,situacao,situacao_rotulo,situacao_cor,preco,preco_promocional,qtd_imagens,visto_em");
      req = produto!.cod_cadastro
        ? req.or(`sku.eq.${produto!.sku},and(sku.is.null,cod_cadastro.eq.${produto!.cod_cadastro})`)
        : req.eq("sku", produto!.sku);
      const { data, error } = await req.order("situacao", { ascending: true }).order("id", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Anuncio[];
    },
  });
  const cod = produto?.cod_cadastro ?? produto?.sku ?? "";
  return <Sheet open={!!produto} onOpenChange={o => { if (!o) onFechar(); }}>
    <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
      <SheetHeader>
        <SheetTitle>Anúncios no Mercado Livre — {cod}</SheetTitle>
        <SheetDescription>{produto?.nome} · leitura do Bling, só consulta.</SheetDescription>
      </SheetHeader>
      <div className="mt-4">
        {q.isPending ? <Skeleton className="h-24 w-full" />
        : q.error ? <p className="text-sm text-destructive">{(q.error as Error).message}</p>
        : <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead className="w-12">Foto</TableHead><TableHead>Título</TableHead><TableHead>MLB</TableHead>
              <TableHead>Situação</TableHead><TableHead className="text-right">Preço</TableHead>
              <TableHead className="text-right">Fotos</TableHead><TableHead>Lido em</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {q.data!.length === 0 && <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">Nenhum anúncio encontrado.</TableCell></TableRow>}
              {q.data!.map(a => <TableRow key={a.id}>
                <TableCell><MiniFoto url={produto?.foto_url ?? null} origem={produto?.foto_origem ?? null} nome={produto?.nome ?? ""} onAmpliar={() => undefined} /></TableCell>
                <TableCell className="max-w-[260px]">{a.titulo}</TableCell>
                <TableCell>{a.url_ml ? <a href={a.url_ml} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{a.anuncio_loja_id}<ExternalLink className="h-3 w-3" /></a> : a.anuncio_loja_id}</TableCell>
                <TableCell><Selo estado={estadoSeloMl(a.situacao_cor)}>{a.situacao_rotulo ?? `Situação ${a.situacao ?? "?"}`}</Selo></TableCell>
                <TableCell className="text-right tabular-nums">{precoMlTexto(a.preco, a.preco_promocional) ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{a.qtd_imagens ?? "—"}</TableCell>
                <TableCell className="text-muted-foreground">{fmtDataHora(a.visto_em)}</TableCell>
              </TableRow>)}
            </TableBody>
          </Table>}
      </div>
    </SheetContent>
  </Sheet>;
}
