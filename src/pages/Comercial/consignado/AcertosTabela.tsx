import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { urlTitulo } from "@/hooks/tarefas/useTitulosParaVinculo";
import { cn } from "@/lib/utils";
import { temAbatimentoAcerto, valorAPagarAcerto } from "./acertoValores";
import { BotaoAbaterComAcordo } from "@/components/consignado/AbaterComAcordo";
import type { TituloAcordo } from "@/components/consignado/acordoComplemento";

interface Acerto {
  id: string; numero: string | null; competencia: string | null; status: string | null;
  valor_total: number | null; valor_abatimento: number | null; periodo_inicio: string | null;
  periodo_fim: string | null; nf_id: string | null; titulo_id: string | null; titulo_acerto_id: string | null; pedido_sintetico_id: string | null;
}
export function AcertosTabela({ acertos, vivoId, abrir, parceiroId }: { acertos: Acerto[]; vivoId?: string; abrir: (id: string) => void; parceiroId: string }) {
  const nfIds = [...new Set(acertos.flatMap(a => a.nf_id ? [a.nf_id] : []))].sort();
  const tituloIds = [...new Set(acertos.flatMap(a => [a.titulo_id, a.titulo_acerto_id].filter((id): id is string => !!id)))].sort();
  const nfs = useQuery({
    queryKey: ["consignado-acertos-nfs", nfIds], enabled: nfIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("nfs_emitidas").select("id,numero").in("id", nfIds);
      if (error) throw error;
      return data ?? [];
    },
  });
  const titulos = useQuery({
    queryKey: ["consignado-acertos-titulos", tituloIds], enabled: tituloIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("vw_titulo_estado").select("titulo_id,pedido_id,parceiro_id,numero_titulo,vencimento,status,valor,saldo_a_receber").in("titulo_id", tituloIds);
      if (error) throw error;
      return (data ?? []) as TituloAcordo[];
    },
  });
  return <Table className="w-full table-fixed max-md:block">
    <TableHeader className="max-md:hidden"><TableRow>
      <TableHead>Número</TableHead><TableHead>Competência</TableHead><TableHead>Período</TableHead><TableHead>Status</TableHead>
      <TableHead className="text-right">Valor</TableHead><TableHead>NF</TableHead><TableHead>Título</TableHead><TableHead>Pedido sintético</TableHead>
    </TableRow></TableHeader>
    <TableBody className="max-md:block">{acertos.map(a => {
      const nf = nfs.data?.find(n => n.id === a.nf_id);
      const ids = [a.titulo_id, a.titulo_acerto_id].filter((id): id is string => !!id);
      const titulosDaLinha = titulos.data?.filter(t => ids.includes(t.titulo_id)) ?? [];
      return <TableRow key={a.id} data-foco-id={a.id} tabIndex={0} aria-label={`Acerto ${a.numero ?? a.id}`} className={cn("cursor-pointer text-xs max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:p-3", a.id === vivoId && "bg-warning/10")} onClick={() => abrir(a.id)} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrir(a.id); } }}>
        <TableCell className="break-words font-mono underline max-md:col-span-2">{a.numero ?? "—"}</TableCell>
        <TableCell className="break-words"><span className="block text-muted-foreground md:hidden">Competência</span>{formatDateBR(a.competencia)}</TableCell>
        <TableCell className="break-words"><span className="block text-muted-foreground md:hidden">Período</span>{a.periodo_inicio && a.periodo_fim ? `${formatDateBR(a.periodo_inicio)}–${formatDateBR(a.periodo_fim)}` : "—"}</TableCell>
        <TableCell><Badge variant={a.id === vivoId ? "outline" : "secondary"} className="whitespace-normal text-[10px]">{a.status ?? "—"}</Badge></TableCell>
        <TableCell className="text-right tabular-nums">{formatBRL(valorAPagarAcerto(a))}{temAbatimentoAcerto(a) && <div className="text-muted-foreground line-through">{formatBRL(a.valor_total)}</div>}</TableCell>
        <TableCell className="break-words" onClick={e => e.stopPropagation()}><span className="block text-muted-foreground md:hidden">NF</span>{!a.nf_id ? "—" : nfs.isError ? <span role="alert" className="text-destructive">{nfs.error.message}</span> : nfs.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link className="inline-flex items-center gap-1 underline" to={`/administrativo/contabilidade/nfs-venda?aba=notas&nf_busca=${encodeURIComponent(nf?.numero ?? "")}&nf_foco=${a.nf_id}`}>{nf?.numero ?? "—"}<ExternalLink className="h-3 w-3 shrink-0" /></Link>}</TableCell>
        <TableCell className="break-words" onClick={e => e.stopPropagation()}><span className="block text-muted-foreground md:hidden">Título</span>{!ids.length ? "—" : titulos.isError ? <span role="alert" className="text-destructive">{titulos.error.message}</span> : titulos.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : titulosDaLinha.length ? <div className="space-y-3">{titulosDaLinha.map(titulo => <div key={titulo.titulo_id} className="space-y-1"><Link to={urlTitulo(titulo.titulo_id)} className="underline">{titulo.numero_titulo ?? "—"}</Link><div className="text-muted-foreground">{formatDateBR(titulo.vencimento)} · {titulo.status ?? "—"} · saldo {formatBRL(titulo.saldo_a_receber)}</div><BotaoAbaterComAcordo parceiroId={parceiroId} titulo={titulo} /></div>)}</div> : "—"}</TableCell>
        <TableCell onClick={e => e.stopPropagation()}><span className="block text-muted-foreground md:hidden">Pedido sintético</span>{a.pedido_sintetico_id ? <Link to={`/pedidos/${a.pedido_sintetico_id}`} className="inline-flex items-center gap-1 underline">abrir <ExternalLink className="h-3 w-3" /></Link> : "—"}</TableCell>
      </TableRow>;
    })}</TableBody>
  </Table>;
}
