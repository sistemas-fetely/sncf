import { Copy, Loader2, MessageCircle, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatError } from "@/lib/format-error";
import { useDadosImpressao, useDanfeEtiqueta } from "./useMesaSp";
import { imprimirEtiquetaEntrega } from "./impressaoMesa";
import { dadosEntregaDespacho } from "./dadosEntregaDespacho";

export function DadosEntregaDespacho({ pedidoId, bloqueado }: { pedidoId: string; bloqueado: boolean }) {
  const dadosQ = useDadosImpressao(pedidoId);
  const dados = dadosQ.data;
  const danfeQ = useDanfeEtiqueta(pedidoId, !!dados?.nf);
  const entrega = dados ? dadosEntregaDespacho(dados) : null;

  async function copiar(valor: string) {
    try {
      await navigator.clipboard.writeText(valor);
      toast.success("Copiado");
    } catch (e) {
      toast.error(formatError(e));
    }
  }

  function reimprimir() {
    if (bloqueado || !dados) return;
    try {
      if (!danfeQ.data) toast.warning("DANFE etiqueta indisponível — use a DANFE do Bling");
      if (!imprimirEtiquetaEntrega({ ...dados, servico_correios: null }, danfeQ.data)) {
        toast.error("O navegador bloqueou a janela de impressão. Libere pop-ups para esta página.");
      }
    } catch (e) {
      toast.error(formatError(e));
    }
  }

  return (
    <section aria-label="Dados da entrega" className="space-y-3 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Dados da entrega</h3>
        <Button type="button" size="sm" disabled={!entrega || dadosQ.isError} onClick={() => entrega && void copiar(entrega.tudo)}>
          <Copy aria-hidden="true" />Copiar tudo
        </Button>
      </div>
      {dadosQ.isLoading && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Carregando dados da entrega…</p>}
      {dadosQ.error ? <p role="alert" className="break-words text-destructive">{formatError(dadosQ.error)}</p> : entrega && (
        <>
          <dl className="space-y-2">
            {entrega.linhas.map(({ rotulo, valor }) => (
              <div key={rotulo} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <dt className="text-muted-foreground">{rotulo}</dt>
                  <dd className="break-words">
                    {rotulo === "Telefone" && entrega.telefone.tel
                      ? <a href={entrega.telefone.tel} className="underline underline-offset-4">{valor}</a>
                      : valor}
                  </dd>
                </div>
                {rotulo === "Telefone" && entrega.telefone.whatsapp && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button type="button" size="sm" variant="outline" className="h-8 w-8 shrink-0 p-0" asChild>
                        <a href={entrega.telefone.whatsapp} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"><MessageCircle className="h-4 w-4" aria-hidden="true" /></a>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>WhatsApp</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button type="button" size="sm" variant="outline" className="h-8 w-8 shrink-0 p-0" aria-label={`Copiar ${rotulo}`} onClick={() => void copiar(valor)}>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Copiar {rotulo}</TooltipContent>
                </Tooltip>
              </div>
            ))}
          </dl>
          {entrega.incompleto && <p className="text-warning">Endereço/telefone incompleto no pedido</p>}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={bloqueado || !dados || dadosQ.isError || danfeQ.isFetching} onClick={reimprimir}>
          <Printer aria-hidden="true" />Reimprimir etiqueta{dados?.volumes != null && dados.volumes > 1 ? ` (${dados.volumes})` : ""}
        </Button>
        {danfeQ.isFetching && <span className="text-xs text-muted-foreground">Lendo DANFE etiqueta…</span>}
      </div>
    </section>
  );
}