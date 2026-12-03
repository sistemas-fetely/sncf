import { useMemo, useState, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import * as XLSX from "xlsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Loader2, Download, ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatError } from "@/lib/format-error";
import { useEstadoTela, resolverAcao, abrirDetalhe } from "@/lib/navegacao";
import { useNivel } from "@/hooks/useNivel";
import { usePedidoRentabilidadeMes, type PedidoRentabilidade } from "@/hooks/financas/usePedidoRentabilidade";
import { ROTULO_PENDENCIA, ROTULO_TAXA_FONTE } from "@/lib/faturamento/margemPedido";

const brl = (v: number | null | undefined) =>
  v == null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v));
const pct = (v: number | null | undefined) => (v == null ? "—" : `${(Number(v) * 100).toFixed(1)}%`);
const num = (v: number | null | undefined) => Number(v ?? 0);
const dataBr = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00").toLocaleDateString("pt-BR") : "—");

type Col = "pedido" | "data" | "canal" | "modal" | "receita" | "cmv" | "frete_cobrado" | "frete_real"
  | "taxa" | "comissao" | "margem" | "margem_pct";
type Dir = "asc" | "desc";

const canalDe = (r: PedidoRentabilidade) => r.marketplace ?? r.canal ?? "—";
const modalDe = (r: PedidoRentabilidade) => (r.executor && r.modal === "FRETE_FETELY" ? `Frete Fetely · ${r.executor}` : r.modal ?? "—");

function valorCol(r: PedidoRentabilidade, c: Col): number | string {
  switch (c) {
    case "pedido": return r.id_externo ?? "";
    case "data": return r.data_pedido ?? "";
    case "canal": return canalDe(r);
    case "modal": return modalDe(r);
    case "receita": return num(r.receita_produto) + num(r.frete_cobrado);
    case "cmv": return num(r.cmv);
    case "frete_cobrado": return num(r.frete_cobrado);
    case "frete_real": return num(r.frete_real);
    case "taxa": return num(r.taxa_pagamento);
    case "comissao": return num(r.comissao_representante);
    case "margem": return num(r.margem_contribuicao);
    case "margem_pct": return r.margem_pct ?? -Infinity;
  }
}

export function AbaRentabilidadePedido({ mes }: { mes: string }) {
  const navigate = useNavigate();
  const { temNivel } = useNivel();
  const { data: rows = [], isLoading, isError, error } = usePedidoRentabilidadeMes(mes);
  const [st, setSt] = useEstadoTela({
    rp_canal: "todos", rp_cd: "todos", rp_modal: "todos", rp_neg: "", rp_inc: "", rp_busca: "",
  }, { replaceKeys: ["rp_busca"] });
  const set = (k: string) => (v: SetStateAction<string>) =>
    setSt({ [k]: resolverAcao(v, (st as any)[k]) } as never);
  const [sortCol, setSortCol] = useState<Col>("margem");
  const [sortDir, setSortDir] = useState<Dir>("asc");
  const toggle = (c: Col) => {
    if (sortCol !== c) { setSortCol(c); setSortDir("desc"); } else setSortDir(sortDir === "asc" ? "desc" : "asc");
  };

  const opcoes = (f: (r: PedidoRentabilidade) => string) =>
    Array.from(new Set(rows.map(f))).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const canais = useMemo(() => opcoes(canalDe), [rows]);
  const cds = useMemo(() => opcoes((r) => r.cd ?? "—"), [rows]);
  const modais = useMemo(() => opcoes(modalDe), [rows]);

  const lista = useMemo(() => {
    const b = String(st.rp_busca).trim().toLowerCase();
    const f = rows.filter((r) =>
      (st.rp_canal === "todos" || canalDe(r) === st.rp_canal) &&
      (st.rp_cd === "todos" || (r.cd ?? "—") === st.rp_cd) &&
      (st.rp_modal === "todos" || modalDe(r) === st.rp_modal) &&
      (!st.rp_neg || num(r.margem_contribuicao) < 0) &&
      (!st.rp_inc || !r.completo) &&
      (!b || `${r.id_externo ?? ""} ${r.cliente ?? ""}`.toLowerCase().includes(b)));
    const s = sortDir === "asc" ? 1 : -1;
    return [...f].sort((x, y) => {
      const a = valorCol(x, sortCol), c = valorCol(y, sortCol);
      return (typeof a === "number" && typeof c === "number" ? a - c : String(a).localeCompare(String(c), "pt-BR")) * s;
    });
  }, [rows, st, sortCol, sortDir]);

  const tot = useMemo(() => {
    const s = (f: (r: PedidoRentabilidade) => number) => lista.reduce((t, r) => t + f(r), 0);
    const receita = s((r) => num(r.receita_produto) + num(r.frete_cobrado));
    const margem = s((r) => num(r.margem_contribuicao));
    return {
      receita, margem, margem_pct: receita > 0 ? margem / receita : null,
      frete_cobrado: s((r) => num(r.frete_cobrado)), frete_real: s((r) => num(r.frete_real)),
      taxas: s((r) => num(r.taxa_pagamento)),
      negativos: lista.filter((r) => num(r.margem_contribuicao) < 0).length,
      incompletos: lista.filter((r) => !r.completo).length,
    };
  }, [lista]);

  function exportar() {
    const linhas = lista.map((r) => ({
      Pedido: r.id_externo ?? "", Data: dataBr(r.data_pedido), Canal: canalDe(r), CD: r.cd ?? "",
      Modal: modalDe(r), Cliente: r.cliente ?? "", "Fonte receita": r.receita_fonte ?? "",
      "Receita produto": num(r.receita_produto), "Frete cobrado": num(r.frete_cobrado), ICMS: r.icms ?? "",
      CMV: r.cmv ?? "", "Frete real": r.frete_real ?? "", "Fonte frete": r.frete_fonte ?? "",
      Taxas: r.taxa_pagamento ?? "", "Fonte taxa": r.taxa_fonte ?? "", Comissão: r.comissao_representante ?? "",
      "Margem R$": num(r.margem_contribuicao), "Margem %": r.margem_pct ?? "",
      Completo: r.completo ? "sim" : "não", Pendências: (r.pendencias ?? []).join(", "),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), "Pedidos");
    XLSX.writeFile(wb, `rentabilidade-pedido-${mes}.xlsx`);
  }

  if (isError) {
    return (
      <Card className="border-destructive/50">
        <CardContent className="py-6 text-sm text-destructive">
          Falha ao carregar a rentabilidade por pedido: {formatError(error)}
        </CardContent>
      </Card>
    );
  }

  const H = ({ c, l, r }: { c: Col; l: string; r?: boolean }) => (
    <TableHead className={cn(r && "text-right")}>
      <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggle(c)}>
        {l}
        {sortCol === c ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </TableHead>
  );
  const Sel = ({ k, todos, ops }: { k: string; todos: string; ops: string[] }) => (
    <Select value={(st as any)[k]} onValueChange={set(k)}>
      <SelectTrigger className="w-[170px] h-9"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="todos">{todos}</SelectItem>
        {ops.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-5">
        {[
          ["Receita", brl(tot.receita)],
          ["Margem de contribuição", `${brl(tot.margem)} · ${pct(tot.margem_pct)}`],
          ["Frete cobrado × real", `${brl(tot.frete_cobrado)} × ${brl(tot.frete_real)}`],
          ["Taxas de pagamento", brl(tot.taxas)],
          ["Pedidos negativos", `${tot.negativos} · ${tot.incompletos} incompletos`],
        ].map(([t, v]) => (
          <Card key={t}><CardContent className="pt-4">
            <div className="text-xs text-muted-foreground">{t}</div>
            <div className="text-lg font-medium tabular-nums">{v}</div>
          </CardContent></Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-base">Rentabilidade por pedido · {lista.length}</CardTitle>
            <Input placeholder="Buscar pedido ou cliente…" value={st.rp_busca as string}
              onChange={(e) => set("rp_busca")(e.target.value)} className="max-w-[220px] h-9" />
            <Sel k="rp_canal" todos="Todos os canais" ops={canais} />
            <Sel k="rp_cd" todos="Todos os CDs" ops={cds} />
            <Sel k="rp_modal" todos="Todos os modais" ops={modais} />
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox checked={!!st.rp_neg} onCheckedChange={(v) => set("rp_neg")(v ? "1" : "")} /> Só negativos
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox checked={!!st.rp_inc} onCheckedChange={(v) => set("rp_inc")(v ? "1" : "")} /> Só incompletos
            </label>
            {temNivel(3) && (
              <Button variant="outline" size="sm" className="ml-auto" disabled={lista.length === 0} onClick={exportar}>
                <Download className="h-4 w-4 mr-1.5" /> Exportar XLSX
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Margem = receita + frete cobrado − ICMS − CMV − frete real − taxas − comissão. Parcela não apurada não soma e deixa o pedido incompleto.
          </p>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-gold" /></div>
          ) : lista.length === 0 ? (
            <div className="text-center py-12 text-sm text-muted-foreground">Nenhum pedido no período.</div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <H c="pedido" l="Pedido" /><H c="data" l="Data" /><H c="canal" l="Canal" /><H c="modal" l="Modal" />
                  <H c="receita" l="Receita" r /><H c="cmv" l="CMV" r /><H c="frete_cobrado" l="Frete cobrado" r />
                  <H c="frete_real" l="Frete real" r /><H c="taxa" l="Taxas" r /><H c="comissao" l="Comissão" r />
                  <H c="margem" l="Margem R$" r /><H c="margem_pct" l="Margem %" r /><TableHead>Situação</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {lista.map((r) => {
                    const neg = num(r.margem_contribuicao) < 0;
                    return (
                      <TableRow key={r.pedido_id} data-foco-id={r.pedido_id} className={cn(neg && "bg-destructive/5")}>
                        <TableCell className="text-xs font-mono">
                          <button className="underline-offset-2 hover:underline text-primary"
                            onClick={() => abrirDetalhe(navigate, window.location, `/pedidos/${r.pedido_id}`, { label: "Faturamento", foco: r.pedido_id } as any)}>
                            {r.id_externo ?? "—"}
                          </button>
                        </TableCell>
                        <TableCell className="text-xs">{dataBr(r.data_pedido)}</TableCell>
                        <TableCell className="text-xs">{canalDe(r)}</TableCell>
                        <TableCell className="text-xs">{modalDe(r)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{brl(num(r.receita_produto) + num(r.frete_cobrado))}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{brl(r.cmv)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{brl(r.frete_cobrado)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{brl(r.frete_real)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums" title={ROTULO_TAXA_FONTE[r.taxa_fonte ?? ""] ?? r.taxa_fonte ?? ""}>{brl(r.taxa_pagamento)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{brl(r.comissao_representante)}</TableCell>
                        <TableCell className={cn("text-right text-xs tabular-nums", neg && "text-destructive font-medium")}>{brl(r.margem_contribuicao)}</TableCell>
                        <TableCell className={cn("text-right text-xs tabular-nums", neg && "text-destructive")}>{pct(r.margem_pct)}</TableCell>
                        <TableCell>
                          {r.completo ? (
                            <Badge variant="outline" className="text-success border-success/40">Completo</Badge>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge variant="outline" className="text-warning border-warning/40 cursor-help">Incompleto</Badge>
                              </TooltipTrigger>
                              <TooltipContent>
                                {(r.pendencias ?? []).map((p) => <div key={p}>{ROTULO_PENDENCIA[p] ?? p}</div>)}
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
