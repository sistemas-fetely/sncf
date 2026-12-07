import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CodProduto } from "@/components/produto/CodProduto";
import { ArrowRight, ExternalLink, FileText, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BotaoGuardado } from "@/components/acesso/BotaoGuardado";
import { SeloEstagioTransferencia } from "@/components/transferencias/SeloEstagioTransferencia";
import { RastreioTransferencia } from "@/components/transferencias/RastreioTransferencia";
import { TimelineTransferencia } from "@/components/transferencias/TimelineTransferencia";
import { destinoDetalheTransferencia } from "@/components/transferencias/painelRegras";
import { MiniaturaProduto } from "@/components/estoque/MiniaturaProduto";
import { useImagensPorCod } from "@/hooks/useImagemProduto";
import { formatError } from "@/lib/format-error";
import { fmtData } from "@/lib/data";
import { formatBRL as formatCurrency } from "@/lib/format-currency";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface RecebimentoInfo { data_recebimento: string; divergencias: unknown[] | null }

interface Props {
  pedidoId: string | null;
  onClose: () => void;
  onReceber?: () => void;
  recebimento?: RecebimentoInfo | null;
}

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] text-muted-foreground">{rotulo}</div>
      <div className="text-sm">{children || "—"}</div>
    </div>
  );
}

export function GavetaTransferencia({ pedidoId, onClose, onReceber, recebimento }: Props) {
  const q = useQuery({
    queryKey: ["trs-gaveta", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      const { data: v, error: e1 } = await (supabase as any).from("v_transferencias_internas").select("*").eq("id", pedidoId).maybeSingle();
      if (e1) throw e1;
      const { data: ped, error: e0 } = await (supabase as any).from("pedidos").select("observacao_pedido, transportadora_id").eq("id", pedidoId).maybeSingle();
      if (e0) throw e0;
      let ehCorreios = false;
      if (ped?.transportadora_id) {
        const { data: tr, error: eT } = await (supabase as any).from("parceiros_comerciais")
          .select("nome_fantasia, razao_social").eq("id", ped.transportadora_id).maybeSingle();
        if (eT) throw eT;
        ehCorreios = /correio/i.test(`${tr?.nome_fantasia ?? ""} ${tr?.razao_social ?? ""}`);
      }
      const { data: nfs, error: e2 } = await (supabase as any).from("nfs_emitidas")
        .select("numero,serie,chave_acesso,data_emissao,situacao,pdf_url,xml_url,substituida_por_nf_id")
        .eq("pedido_venda_id", pedidoId).order("data_emissao", { ascending: false });
      if (e2) throw e2;
      const lista = (nfs ?? []) as any[];
      const nf = lista.find((n) => v?.nf_numero && n.numero === v.nf_numero) ?? lista.find((n) => !n.substituida_por_nf_id) ?? lista[0] ?? null;
      const { data: its, error: e3 } = await (supabase as any).from("pedido_itens")
        .select("id,sku,descricao,quantidade,valor_unitario,subtotal,ordem").eq("pedido_id", pedidoId).order("ordem");
      if (e3) throw e3;
      const itens = (its ?? []) as any[];
      const skus = [...new Set(itens.map((i) => i.sku).filter(Boolean))];
      const prods = new Map<string, { cod_cadastro: string | null; nome_comercial: string | null }>();
      if (skus.length) {
        const { data: ps, error: e4 } = await (supabase as any).from("sncf_produtos").select("sku,cod_cadastro,nome_comercial").in("sku", skus);
        if (e4) throw e4;
        (ps ?? []).forEach((p: any) => prods.set(p.sku, p));
      }
      const codsC = [v?.origem_codigo, v?.destino_codigo].filter(Boolean);
      const rotulos = new Map<string, string>();
      if (codsC.length) {
        const { data: cs, error: e5 } = await (supabase as any).from("centro_distribuicao").select("codigo,rotulo_curto,nome").in("codigo", codsC);
        if (e5) throw e5;
        (cs ?? []).forEach((c: any) => rotulos.set(c.codigo, c.rotulo_curto ?? c.nome ?? c.codigo));
      }
      let caixas: number | null = null;
      if (v?.id_externo) {
        const { data: xe, error: e6 } = await (supabase as any).from("xpm_expedicao")
          .select("quantidade_volumes").eq("codigo", v.id_externo).is("suprimida_em", null)
          .order("data_expedicao", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        if (e6) throw e6;
        caixas = xe?.quantidade_volumes != null ? Number(xe.quantidade_volumes) : null;
      }
      return { v, ehCorreios, rotulos, caixas, obs: ped?.observacao_pedido as string | null, nf, itens: itens.map((i) => ({ ...i, prod: prods.get(i.sku) ?? null })) };
    },
  });
  const d = q.data;
  const fotos = useImagensPorCod((d?.itens ?? []).map((i: any) => i.prod?.cod_cadastro));
  const v = d?.v;
  const rot = (c: string | null) => (c ? d?.rotulos.get(c) ?? c : null);
  const pecas = (d?.itens ?? []).reduce((s: number, i: any) => s + Number(i.quantidade ?? 0), 0);
  const valor = (d?.itens ?? []).reduce((s: number, i: any) => s + Number(i.subtotal ?? Number(i.quantidade ?? 0) * Number(i.valor_unitario ?? 0)), 0);
  const divs = Array.isArray(recebimento?.divergencias) ? recebimento!.divergencias! : [];
  const destinoDetalhe = v ? destinoDetalheTransferencia({ canal: v.canal ?? null, origem_codigo: v.origem_codigo ?? null, estagio: v.estagio ?? null }) : null;

  return (
    <Sheet open={!!pedidoId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="superficie-tabelas w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{v?.id_externo ?? "Transferência"}</SheetTitle>
          {pedidoId && destinoDetalhe && (
            <Link
              to={destinoDetalhe === "mesa" ? `/logistica/expedicao-sp?pedido=${pedidoId}` : `/pedidos/${pedidoId}`}
              className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline"
            >
              {destinoDetalhe === "mesa" ? "Abrir na Expedição SP" : "Abrir pedido"}<ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
        </SheetHeader>
        {q.isLoading ? (
          <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : q.isError ? (
          <p className="p-4 text-sm text-destructive">Falha ao carregar: {formatError(q.error)}</p>
        ) : d && (
          <div className="mt-4 space-y-5">
            {pedidoId && <TimelineTransferencia pedidoId={pedidoId} />}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {v?.estagio && <SeloEstagioTransferencia estagio={v.estagio} blingIdDestino={v.bling_id_destino} blingEnvioErro={v.bling_envio_erro} />}
                {v?.finalidade_rotulo && <Badge variant="secondary">{v.finalidade_rotulo}</Badge>}
              </div>
              <div className="flex items-center gap-2 text-sm font-medium">
                {rot(v?.origem_codigo) ?? "—"} <ArrowRight className="h-4 w-4 text-muted-foreground" /> {rot(v?.destino_codigo) ?? "—"}
              </div>
              {d.obs && <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-sm">{d.obs}</p>}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Campo rotulo="Pedido">{fmtData(v?.data_pedido)}</Campo>
                <Campo rotulo="NF">{v?.nf_data_emissao ? fmtData(v.nf_data_emissao) : ""}</Campo>
                <Campo rotulo="Previsão">{v?.data_entrega_prevista ? fmtData(v.data_entrega_prevista) : ""}</Campo>
                <Campo rotulo="Entrega">{v?.entregue_em ? fmtData(v.entregue_em) : ""}</Campo>
                {recebimento && <Campo rotulo="Recebido em">{fmtData(recebimento.data_recebimento)}</Campo>}
              </div>
            </section>

            {pedidoId && <RastreioTransferencia pedidoId={pedidoId} ehCorreios={d.ehCorreios} />}

            <section className="space-y-2 rounded-md border p-3">
              <h4 className="text-sm font-medium">Nota fiscal</h4>
              {d.nf ? (
                <>
                  <div className="grid grid-cols-4 gap-3">
                    <Campo rotulo="Número">{d.nf.numero}</Campo>
                    <Campo rotulo="Série">{d.nf.serie}</Campo>
                    <Campo rotulo="Emissão">{fmtData(d.nf.data_emissao)}</Campo>
                    <Campo rotulo="Caixas">{d.caixas}</Campo>
                  </div>
                  <Campo rotulo="Chave"><span className="break-all font-mono text-[11px]">{d.nf.chave_acesso}</span></Campo>
                  <div className="flex gap-3 text-sm">
                    {d.nf.pdf_url && <a href={d.nf.pdf_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline"><FileText className="h-4 w-4" /> PDF</a>}
                    {d.nf.xml_url && <a href={d.nf.xml_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline"><FileText className="h-4 w-4" /> XML</a>}
                  </div>
                </>
              ) : <p className="text-sm text-muted-foreground">Sem NF emitida para este pedido.</p>}
            </section>

            {recebimento && (
              <section className="space-y-2 rounded-md border p-3">
                <h4 className="text-sm font-medium">Divergências no recebimento</h4>
                {divs.length === 0 ? <p className="text-sm text-muted-foreground">Recebido conforme.</p> : (
                  <ul className="space-y-1 text-sm">
                    {divs.map((x: any, i) => (
                      <li key={i} className="text-destructive">
                        {typeof x === "object" && x ? Object.entries(x).map(([k, val]) => `${k}: ${String(val)}`).join(" · ") : String(x)}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h4 className="text-sm font-medium">Itens</h4>
                <span className="text-sm text-muted-foreground tabular-nums">{pecas} peças · {formatCurrency(valor)}</span>
              </div>
              <div className="rounded-md border">
                <Table className="text-[12px]">
                  <TableHeader><TableRow>
                    <TableHead className="w-[52px]" /><TableHead>Código</TableHead><TableHead>Produto</TableHead>
                    <TableHead className="text-right">Qtd.</TableHead><TableHead className="text-right">Valor (custo)</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {d.itens.map((i: any) => (
                      <TableRow key={i.id}>
                        <TableCell><MiniaturaProduto url={i.prod?.cod_cadastro ? fotos.data?.get(i.prod.cod_cadastro)?.imagem_url : null} nome={i.prod?.nome_comercial ?? i.descricao} /></TableCell>
                        <TableCell><CodProduto chave={i.sku} /></TableCell>
                        <TableCell>{i.prod?.nome_comercial ?? i.descricao ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{Number(i.quantidade ?? 0)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCurrency(Number(i.subtotal ?? Number(i.quantidade ?? 0) * Number(i.valor_unitario ?? 0)))}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>

            {onReceber && (
              <div className="flex justify-end">
                <BotaoGuardado slug="acao.trs_receber_destino" rotuloAcao="Receber transferência no centro de destino" onClick={onReceber}>Receber</BotaoGuardado>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
