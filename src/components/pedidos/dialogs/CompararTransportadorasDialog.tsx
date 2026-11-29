import { entregaPrevista } from "@/lib/logistica/correiosEntrega";
import { useEffect, useState } from "react";
import { Loader2, Info } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatBRL } from "@/lib/format-currency";
import { cn } from "@/lib/utils";
import type { FreteComparativoOpcao, FreteComparativoResult, SugestaoTransportadora } from "@/hooks/pedidos/useFreteComparativo";
import type { OpcaoCorreios } from "@/hooks/pedidos/useCotacaoCorreios";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isLoading: boolean;
  data: FreteComparativoResult | undefined;
  valorAtual: number;
  onEscolher: (opcao: FreteComparativoOpcao | OpcaoCorreios) => void;
  correios?: { isLoading: boolean; data?: { opcoes: OpcaoCorreios[] }; error?: Error | null };
  sugestao?: { isLoading: boolean; data?: SugestaoTransportadora; error?: Error | null };
}

type OpcaoLista = FreteComparativoOpcao | OpcaoCorreios;
const ehCorreios = (o: OpcaoLista): o is OpcaoCorreios => (o as OpcaoCorreios).fonte === "correios";

const BREAKDOWN_LABEL: Record<string, string> = {
  base: "Base",
  gris: "GRIS",
  adv: "Ad valorem",
  icms: "ICMS",
  fv: "FV",
  pedagio: "Pedágio",
  txa: "TXA",
  adm: "ADM",
  tx_coleta: "Tx. coleta",
  tas: "TAS",
};

function fmtM3(v: number): string {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}


function renderBreakdown(b: Record<string, number> | null | undefined): string {
  if (!b) return "";
  return Object.entries(b)
    .filter(([, v]) => Number(v) !== 0)
    .map(([k, v]) => `${BREAKDOWN_LABEL[k] ?? k}: ${formatBRL(Number(v))}`)
    .join(" · ");
}

export function CompararTransportadorasDialog({
  open,
  onOpenChange,
  isLoading,
  data,
  valorAtual,
  onEscolher,
  correios,
  sugestao,
}: Props) {
  const opcoesCorreios: OpcaoLista[] = correios && !correios.isLoading && !correios.error ? (correios.data?.opcoes ?? []).filter((o) => !o.erro && o.valor_estimado != null) : [];
  // Cotação viva da API substitui o espelho em cache (fonte api_cache) do comparativo.
  const cotacaoVivaRecebida = !!correios?.data && !correios.isLoading;
  const opcoesBanco = (data?.opcoes ?? []).filter((o) => !(cotacaoVivaRecebida && o.fonte === "api_cache"));
  const opcoes: OpcaoLista[] = [...opcoesBanco, ...opcoesCorreios].sort((a, b) => {
    const va = a.valor_estimado;
    const vb = b.valor_estimado;
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return va - vb;
  });

  const sug = sugestao && !sugestao.isLoading && !sugestao.error ? sugestao.data : undefined;
  const [destinoConfirmado, setDestinoConfirmado] = useState(false);
  useEffect(() => { if (open) setDestinoConfirmado(false); }, [open]);
  const aguardaDestino = !!sug?.confirmar_destino && !destinoConfirmado;
  const servicoDe = (o: OpcaoLista): string | null =>
    ehCorreios(o) ? String((o.estimativa_json as any)?.servico ?? "") || null : (o.servico ?? null);
  const ehSugerida = (o: OpcaoLista): boolean => {
    if (!sug?.ok || aguardaDestino || !sug.transportadora_id || o.transportadora_id !== sug.transportadora_id) return false;
    if (sug.fonte_preco === "api_cache") return (ehCorreios(o) || o.fonte === "api_cache") && servicoDe(o) === sug.servico;
    return !ehCorreios(o) && o.fonte !== "api_cache";
  };

  const menorValor = opcoes.find((o) => !o.erro && o.valor_estimado != null)?.valor_estimado ?? null;
  const erroGeral = data && !isLoading && !data.opcoes ? (data.erro ?? "Não foi possível calcular o comparativo.") : null;

  const mensagemErroAmigavel = (msg: string): string => {
    const m = msg.toLowerCase();
    if (m.includes("cep")) return "Pedido sem CEP de destino. Preencha o endereço de entrega antes de comparar.";
    if (m.includes("peso") || m.includes("cubagem")) return "Pedido sem peso bruto nem cubagem. Preencha o peso no card antes de comparar.";
    return msg;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Comparar transportadoras</DialogTitle>
          <DialogDescription>
            Cotação em todas as tabelas de preço vigentes. O objetivo é substituir o frete digitado de cabeça. Correios cotado ao vivo no contrato.
          </DialogDescription>
        </DialogHeader>

        {isLoading && (
          <div className="flex items-center gap-2 py-8 justify-center text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Consultando tabelas de frete…
          </div>
        )}

        {!isLoading && erroGeral && (
          <div className="py-6 text-sm text-destructive">
            {mensagemErroAmigavel(erroGeral)}
          </div>
        )}

        {!isLoading && data && data.opcoes && (
          <>
            <div className="text-xs text-muted-foreground space-y-0.5">
              <p>
                CEP destino <span className="font-medium text-foreground">{data.cep_destino ?? "—"}</span>
                {data.opcoes[0]?.uf_destino && <> · {data.opcoes[0].uf_destino}</>}
                {data.cep_fonte === "cadastro_cliente" && (
                  <span className="ml-2 text-warning">· CEP do cadastro do cliente — pedido sem endereço de entrega. Confirme o destino antes de escolher.</span>
                )}
              </p>
              <p>
                Peso considerado: <span className="font-medium text-foreground">{data.peso_usado} kg</span>
                {data.peso_fonte === "cubado" && data.peso_cubado != null && data.peso_bruto != null && (
                  <span className="ml-2 text-warning">
                    peso cubado ({data.peso_cubado} kg) maior que o bruto ({data.peso_bruto} kg) — a transportadora cobra pelo maior
                  </span>
                )}
                {data.peso_fonte === "bruto" && <span className="ml-2">· peso bruto</span>}
                {data.peso_fonte === "informado" && <span className="ml-2">· peso informado</span>}
              </p>
              {(data.caixas_estimadas != null || data.cubagem_expedicao_m3 != null) && (
                <p>
                  Estimativa:{" "}
                  <span className="font-medium text-foreground">
                    {data.caixas_estimadas != null ? `${data.caixas_estimadas} caixa${data.caixas_estimadas === 1 ? "" : "s"}` : "caixas —"}
                  </span>
                  {data.cubagem_expedicao_m3 != null && (
                    <> · <span className="font-medium text-foreground">{fmtM3(Number(data.cubagem_expedicao_m3))} m³</span> cubados</>
                  )}
                </p>
              )}
            </div>


            {sug?.confirmar_destino && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                <span>{destinoConfirmado ? "Destino confirmado — sugestão liberada." : "Destino veio do cadastro do cliente. Confirme o destino para ver a sugestão."}</span>
                {!destinoConfirmado && (
                  <Button size="sm" variant="outline" className="h-7" onClick={() => setDestinoConfirmado(true)}>Confirmar destino</Button>
                )}
              </div>
            )}
            {sug && sug.correios_avaliado === false && sug.motivo_exclusao && (
              <p className="text-xs text-muted-foreground">Correios não avaliados: {sug.motivo_exclusao}</p>
            )}
            <p className="text-xs text-muted-foreground">A sugestão considera só tabelas calibradas (cotação conferida contra CT-e real).</p>

            {sugestao?.error && (
              <p className="text-xs text-destructive">Sugestão automática: {sugestao.error.message}</p>
            )}
            {sug && sug.ok === false && sug.motivo && (
              <p className="text-xs text-muted-foreground">Sugestão automática: {sug.motivo}</p>
            )}

            {opcoes.length === 0 && !correios?.isLoading && !correios?.error ? (
              <p className="py-6 text-sm text-muted-foreground text-center">
                Nenhuma transportadora com tabela de preço vigente.
              </p>
            ) : (
              <div className="rounded-md border border-border/60 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Transportadora</TableHead>
                      <TableHead className="text-right">Valor estimado</TableHead>
                      <TableHead className="text-right">Prazo</TableHead>
                      <TableHead className="text-right">% do pedido</TableHead>
                      <TableHead>Zona</TableHead>
                      <TableHead className="text-right">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {correios?.isLoading && (
                      <TableRow className="text-muted-foreground">
                        <TableCell colSpan={6}>
                          <span className="inline-flex items-center gap-2 text-sm">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Correios · cotando…
                          </span>
                        </TableCell>
                      </TableRow>
                    )}
                    {correios?.error && (
                      <TableRow className="text-muted-foreground">
                        <TableCell><span className="font-medium text-foreground">Correios</span></TableCell>
                        <TableCell className="text-right"><span className="text-xs italic">{correios.error.message}</span></TableCell>
                        <TableCell className="text-right text-sm">—</TableCell>
                        <TableCell className="text-right"><span className="text-muted-foreground text-xs">—</span></TableCell>
                        <TableCell className="text-xs text-muted-foreground">—</TableCell>
                        <TableCell />
                      </TableRow>
                    )}
                    {opcoes.map((o, idx) => {
                      const oc = ehCorreios(o) ? o : null;
                      const temErro = !!o.erro || o.valor_estimado == null;
                      const isMenor = !temErro && menorValor != null && o.valor_estimado === menorValor;
                      const isSugerida = !temErro && ehSugerida(o);
                      const naoCalibrada = o.fonte === "tabela" && o.elegivel_default === false;

                      const pct = o.pct_sobre_pedido != null ? Number(o.pct_sobre_pedido) : null;
                      const pctAlto = pct != null && pct > 20;
                      const diff = !temErro && valorAtual > 0 && o.valor_estimado != null ? o.valor_estimado - valorAtual : null;

                      return (
                        <TableRow
                          key={(o.transportadora_id ?? "") + (oc?.servico_codigo ?? "") + idx}
                          className={cn(
                            temErro && "text-muted-foreground",
                            isMenor && "bg-success/10",
                            isSugerida && "ring-2 ring-inset ring-primary bg-primary/5",
                          )}
                          aria-selected={isSugerida}
                        >
                          <TableCell>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-foreground">{o.transportadora_nome}</span>
                              {isMenor && <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-success/40 text-success">Mais barata</Badge>}
                              {isSugerida && (o.fonte === "tabela" ? (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Badge className="text-[10px] px-1.5 py-0 cursor-help">Sugerida · calibrada</Badge>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-sm text-xs">{o.calibracao_motivo ?? "Motivo não informado."}</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              ) : (
                                <Badge className="text-[10px] px-1.5 py-0">Sugerida</Badge>
                              ))}
                              {naoCalibrada && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className="inline-flex items-center gap-1 cursor-help">
                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-warning/40 text-warning">Não calibrada</Badge>
                                        <Info className="h-3.5 w-3.5 text-muted-foreground" aria-label="Por que esta tabela não entra na sugestão" />
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-sm text-xs">{o.calibracao_motivo ?? "Motivo não informado."}</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}

                              {(oc || o.fonte === "api_cache") && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{oc ? "via API" : "API (cache)"}</Badge>}
                              {oc && oc.situacao === "improvavel" && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-warning/40 text-warning cursor-help">Improvável</Badge>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-sm text-xs">{oc.motivo ?? "—"}</TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                              {oc && oc.avisos.length > 0 && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" aria-label="Avisos" />
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-sm text-xs">
                                      <ul className="space-y-0.5">{oc.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                            </div>
                            {o.cnpj && <p className="text-[11px] text-muted-foreground">{o.cnpj}</p>}
                          </TableCell>
                          <TableCell className="text-right">
                            {temErro ? (
                              <span className="text-xs italic">{o.erro ?? "sem cotação"}</span>
                            ) : (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="font-medium cursor-help">{formatBRL(o.valor_estimado ?? 0)}</span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-sm text-xs">
                                    {oc
                                      ? (oc.por_volume.map((pv) => `${pv.quantidade} × ${formatBRL(Number(pv.preco_unit ?? 0))}`).join(" · ") || "sem detalhamento")
                                      : (renderBreakdown(o.breakdown) || "sem detalhamento")}
                                  </TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}
                          </TableCell>
                          <TableCell className="text-right text-sm">
                            {temErro ? "—" : oc ? entregaPrevista(oc.data_prevista) ?? (o.prazo_dias != null ? `${o.prazo_dias}d` : "—") : o.prazo_dias != null ? `${o.prazo_dias}d` : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            {pct != null ? (
                              <Badge variant={pctAlto ? "destructive" : "outline"} className="text-[10px] px-1.5 py-0">
                                {pct.toFixed(1)}%
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground text-xs">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{o.zona ?? "—"}</TableCell>
                          <TableCell className="text-right">
                            {!temErro && (
                              <div className="flex items-center justify-end gap-2">
                                {diff != null && Math.abs(diff) >= 0.01 && (
                                  <span className={cn("text-[11px]", diff > 0 ? "text-destructive" : "text-success")}>
                                    {diff > 0 ? "+" : ""}{formatBRL(diff)} vs cobrado
                                  </span>
                                )}
                                <Button size="sm" variant={isSugerida ? "default" : "outline"} className="h-7" onClick={() => onEscolher(o)}>
                                  Usar esta
                                </Button>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
