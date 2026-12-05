/**
 * Vendas de cartão/PIX Safrapay sem pedido — pagamento órfão desde o D+1 da venda.
 * Repasses (lotes do extrato) continuam em Conciliação › Cartão.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Check, ChevronsUpDown, Loader2, MoreHorizontal, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatBRL } from "@/lib/format-currency";
import { rawMessage } from "@/lib/format-error";
import { cn } from "@/lib/utils";
import { motivoOrfaoValido, separarVendasSafrapay } from "@/lib/financeiro/orfaos";
import { useClassesSaidaOrfao } from "@/hooks/financeiro/useConciliacaoOrfaos";
import {
  useAtribuirVendaSafrapay, useBuscarDestinoVendaSafrapay, useDesfazerNaoRecebivelVendaSafrapay,
  useNaoRecebivelVendaSafrapay, type CandidatoVendaSafrapay, type VendaSafrapayOrfa,
} from "@/hooks/financeiro/useVendasSafrapayOrfas";

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const resumo = (v: VendaSafrapayOrfa) => `${formatBRL(v.valor_bruto)} · ${dataHora(v.data_hora)} · NSU ${v.nsu}`;

function DialogAtribuir({ venda, onFechar }: { venda: VendaSafrapayOrfa; onFechar: () => void }) {
  const unico = venda.n_candidatos === 1 ? venda.candidatos[0] : null;
  const [destino, setDestino] = useState<CandidatoVendaSafrapay | null>(unico);
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState("");
  const busca = useBuscarDestinoVendaSafrapay(termo);
  const atribuir = useAtribuirVendaSafrapay();
  const opcoes = termo.trim().length >= 2 ? busca.data ?? [] : venda.candidatos;
  async function confirmar() {
    if (!destino) return;
    try {
      await atribuir.mutateAsync({ nsu: venda.nsu, pedido_id: destino.pedido_id, titulo_id: destino.titulo_id });
      toast.success(`Venda ${venda.nsu} atribuída a ${destino.rotulo}`);
      onFechar();
    } catch (e) { toast.error("Não foi possível atribuir esta venda", { description: rawMessage(e) }); }
  }
  return <Dialog open onOpenChange={o => !o && !atribuir.isPending && onFechar()}><DialogContent className="sm:max-w-[480px]">
    <DialogHeader><DialogTitle>Atribuir ao pedido</DialogTitle><DialogDescription>{resumo(venda)}</DialogDescription></DialogHeader>
    <div className="space-y-1.5"><Label className="text-xs">Pedido ou título de cartão</Label>
      <Popover open={aberto} onOpenChange={setAberto}><PopoverTrigger asChild>
        <Button variant="outline" className="w-full justify-between font-normal"><span className={cn("truncate", !destino && "text-muted-foreground")}>{destino ? `${destino.rotulo} · ${destino.cliente ?? "—"}` : "Buscar por número, cliente ou CPF/CNPJ"}</span><ChevronsUpDown className="h-3.5 w-3.5 opacity-60" /></Button>
      </PopoverTrigger><PopoverContent className="w-[420px] p-0" align="start"><Command shouldFilter={false}>
        <CommandInput placeholder="Número, cliente ou CPF/CNPJ" value={termo} onValueChange={setTermo} />
        <CommandList>{busca.isFetching ? <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> buscando</div> : busca.isError ? <p className="p-3 text-xs text-destructive">{rawMessage(busca.error)}</p> : <CommandEmpty>Nenhum pedido aguardando pagamento encontrado.</CommandEmpty>}
          <CommandGroup>{opcoes.map(c => <CommandItem key={c.titulo_id ?? c.pedido_id} value={c.titulo_id ?? c.pedido_id ?? c.rotulo} onSelect={() => { setDestino(c); setAberto(false); }}>
            <Check className={cn("mr-2 h-3.5 w-3.5", destino && (destino.titulo_id ?? destino.pedido_id) === (c.titulo_id ?? c.pedido_id) ? "opacity-100" : "opacity-0")} />
            <span className="text-xs">{c.rotulo} · {c.cliente ?? "—"}</span><span className="ml-auto text-[10px] text-muted-foreground">{formatBRL(c.valor)}</span>
          </CommandItem>)}</CommandGroup></CommandList>
      </Command></PopoverContent></Popover>
      {destino && Math.abs(Number(destino.valor) - Number(venda.valor_bruto)) > 0.01 && <p className="text-xs text-warning">Valor diferente da venda ({formatBRL(destino.valor)}); a confirmação usa a regra do pagamento do pedido.</p>}
    </div>
    <DialogFooter><Button variant="ghost" disabled={atribuir.isPending} onClick={onFechar}>Cancelar</Button><Button disabled={!destino || atribuir.isPending} onClick={confirmar}>{atribuir.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Confirmar pagamento</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function DialogNaoRecebivel({ venda, onFechar }: { venda: VendaSafrapayOrfa; onFechar: () => void }) {
  const classes = useClassesSaidaOrfao();
  const marcar = useNaoRecebivelVendaSafrapay();
  const desfazer = useDesfazerNaoRecebivelVendaSafrapay();
  const [classe, setClasse] = useState(""); const [motivo, setMotivo] = useState("");
  async function confirmar() {
    try {
      const r = await marcar.mutateAsync({ nsu: venda.nsu, classe, motivo: motivo.trim() });
      toast.success(`${formatBRL(venda.valor_bruto)} saiu da fila como ${r.classe_nome}`, { action: { label: "Desfazer", onClick: async () => {
        try { await desfazer.mutateAsync(venda.nsu); toast.success("Venda devolvida à fila"); } catch (e) { toast.error(rawMessage(e)); }
      } } });
      onFechar();
    } catch (e) { toast.error(rawMessage(e)); }
  }
  return <Dialog open onOpenChange={o => !o && !marcar.isPending && onFechar()}><DialogContent>
    <DialogHeader><DialogTitle>Não é recebível</DialogTitle><DialogDescription>{resumo(venda)}</DialogDescription></DialogHeader>
    {classes.isError ? <p className="text-sm text-destructive">{rawMessage(classes.error)}</p> : classes.isLoading ? <Skeleton className="h-10" /> :
      <div className="space-y-2"><Label htmlFor="classe-venda-sp">O que é esta venda?</Label><Select value={classe} onValueChange={setClasse}><SelectTrigger id="classe-venda-sp"><SelectValue placeholder="Selecionar" /></SelectTrigger><SelectContent>{classes.data?.map(c => <SelectItem key={c.codigo} value={c.codigo}>{c.nome}</SelectItem>)}</SelectContent></Select></div>}
    <div className="space-y-2"><Label htmlFor="motivo-venda-sp">Motivo</Label><Textarea id="motivo-venda-sp" value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ex.: venda de teste estornada no mesmo dia" /></div>
    <DialogFooter><Button variant="ghost" disabled={marcar.isPending} onClick={onFechar}>Cancelar</Button><Button disabled={marcar.isPending || !motivoOrfaoValido(classe, motivo)} onClick={confirmar}>{marcar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Tirar da fila</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function Bloco({ titulo, linhas, pronto, atribuir, retirar }: { titulo: string; linhas: VendaSafrapayOrfa[]; pronto: boolean; atribuir: (v: VendaSafrapayOrfa) => void; retirar: (v: VendaSafrapayOrfa) => void }) {
  if (!linhas.length) return null;
  return <Card className="overflow-hidden border-border bg-card"><CardHeader className="px-4 py-3"><CardTitle className="text-sm font-medium">{titulo} · {linhas.length}</CardTitle></CardHeader>
    <Table className="table-fixed bg-card text-xs [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:h-9" containerClassName="lg:overflow-x-hidden">
      <TableHeader><TableRow><TableHead className="w-[15%]">Data/hora</TableHead><TableHead className="w-[14%] text-right">Bruto · líquido</TableHead><TableHead className="w-[22%]">Venda</TableHead><TableHead className="w-[29%]">Sugestão</TableHead><TableHead className="w-[20%] text-right">Ação</TableHead></TableRow></TableHeader>
      <TableBody>{linhas.map(v => <TableRow key={v.nsu} data-foco-id={v.nsu}>
        <TableCell><span className="block">{dataHora(v.data_hora)}</span><span className={cn("block text-[10px] text-muted-foreground", v.dias_em_aberto >= 7 && "text-warning")}>há {v.dias_em_aberto} dias</span></TableCell>
        <TableCell className="text-right whitespace-nowrap"><span className="block font-medium">{formatBRL(v.valor_bruto)}</span><span className="block text-[10px] text-muted-foreground">{v.valor_liquido != null ? formatBRL(v.valor_liquido) : "—"}</span></TableCell>
        <TableCell><Badge variant="secondary" className="mb-1 text-[10px]">Safrapay — venda</Badge><span className="block break-words">{v.modalidade ?? "—"}{v.produto && v.produto !== v.modalidade ? ` · ${v.produto}` : ""}</span><span className="block text-[10px] text-muted-foreground">NSU {v.nsu} · terminal {v.terminal ?? "—"}</span></TableCell>
        <TableCell>{pronto ? <><span className="block break-words">{v.candidatos[0].rotulo}</span><span className="block text-[10px] text-muted-foreground">{v.candidatos[0].cliente ?? "—"}</span></>
          : v.n_candidatos > 1 ? <span className="text-muted-foreground">{v.n_candidatos} candidatos: {v.candidatos.map(c => c.rotulo).join(", ")}</span>
          : v.links_ambiguos.length > 1 ? <span className="text-muted-foreground">{v.links_ambiguos.length} links pagos no mesmo valor e horário: {v.links_ambiguos.map(l => l.pedido ?? "sem pedido").join(", ")}</span>
          : <span className="text-muted-foreground">sem candidato</span>}</TableCell>
        <TableCell><div className="flex justify-end flex-wrap gap-1">{pronto
          ? <><Button size="sm" className="h-7 gap-1.5 text-xs" onClick={() => atribuir(v)}><Sparkles className="h-3 w-3" />Aceitar</Button><DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Mais ações"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => atribuir(v)}>Atribuir a outro pedido…</DropdownMenuItem><DropdownMenuItem onSelect={() => retirar(v)}>Não é recebível…</DropdownMenuItem></DropdownMenuContent></DropdownMenu></>
          : <><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => atribuir(v)}>Atribuir ao pedido…</Button><Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => retirar(v)}>Não é recebível</Button></>}</div></TableCell>
      </TableRow>)}</TableBody>
    </Table></Card>;
}

export default function VendasSafrapayOrfas({ linhas }: { linhas: VendaSafrapayOrfa[] }) {
  const [emAtribuicao, setEmAtribuicao] = useState<VendaSafrapayOrfa | null>(null);
  const [emRetirada, setEmRetirada] = useState<VendaSafrapayOrfa | null>(null);
  if (!linhas.length) return null;
  const { prontas, identificar } = separarVendasSafrapay(linhas);
  return <section className="space-y-3" aria-label="Vendas Safrapay sem pedido">
    <h3 className="text-sm font-medium">Vendas de cartão/PIX Safrapay sem pedido · {linhas.length} · {formatBRL(linhas.reduce((s, v) => s + Number(v.valor_bruto), 0))}</h3>
    <Bloco titulo="Prontos para aceitar" linhas={prontas} pronto atribuir={setEmAtribuicao} retirar={setEmRetirada} />
    <Bloco titulo="Para identificar" linhas={identificar} pronto={false} atribuir={setEmAtribuicao} retirar={setEmRetirada} />
    {emAtribuicao && <DialogAtribuir key={emAtribuicao.nsu} venda={emAtribuicao} onFechar={() => setEmAtribuicao(null)} />}
    {emRetirada && <DialogNaoRecebivel key={emRetirada.nsu} venda={emRetirada} onFechar={() => setEmRetirada(null)} />}
  </section>;
}
