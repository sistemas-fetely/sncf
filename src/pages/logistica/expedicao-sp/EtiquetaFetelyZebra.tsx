// Etiqueta Fetely + DANFE simplificado: Imprimir (Zebra via QZ), Prévia e Abrir PDF — todos a partir do mesmo ZPL.
// A DANFE é buscada no clique; se falhar, nada sai sem o operador escolher "Imprimir sem DANFE".
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, FileText, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { jsPDF } from "jspdf";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatError } from "@/lib/format-error";
import { escolherImpressora, imprimirZpl, listarImpressoras, qzDisponivel } from "@/lib/impressao/qz";
import { montarDanfeEtiquetaZpl, montarEtiquetaFetelyZpl } from "@/lib/logistica/etiquetaFetelyZpl";
import { imprimirEtiquetaEntrega, imprimirEtiquetaRetirada, type DanfeEtiqueta } from "./impressaoMesa";
import { buscarDanfeNaHora, renderizarZplPng } from "./useMesaSp";
import type { DadosImpressao } from "./tipos";

type Acao = "imprimir" | "previa" | "pdf";
const FAIXA_RETIRADA = "RETIRADA NO BALCÃO";
const POPUP = "O navegador bloqueou a janela. Libere pop-ups para esta página.";

interface Props {
  pedidoId: string;
  dados: DadosImpressao | null;
  retirada: boolean;
  /** Serviço PAC/SEDEX no rodapé (só modal Correios). */
  comServico: boolean;
  rotulo: string;
  disabled?: boolean;
  carregando?: boolean;
}

export function EtiquetaFetelyZebra({ pedidoId, dados, retirada, comServico, rotulo, disabled, carregando }: Props) {
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState<Acao | null>(null);
  const [falhaDanfe, setFalhaDanfe] = useState<{ acao: Acao; erro: string } | null>(null);
  const [previa, setPrevia] = useState<{ aberta: boolean; imgs: string[]; erro: string | null; carregando: boolean }>({ aberta: false, imgs: [], erro: null, carregando: false });

  const dadosEtiqueta = (d: DadosImpressao) => (comServico ? d : { ...d, servico_correios: null });

  /** DANFE: undefined = falhou (já mostrou o diálogo); null = sem DANFE (pedido sem NF ou escolha do operador). */
  async function obterDanfe(acao: Acao, semDanfe: boolean): Promise<DanfeEtiqueta | null | undefined> {
    if (semDanfe) return null;
    if (!dados?.nf) { toast.warning("DANFE etiqueta indisponível — use a DANFE do Bling"); return null; }
    try { return await buscarDanfeNaHora(qc, pedidoId); }
    catch (e) { setFalhaDanfe({ acao, erro: formatError(e) }); return undefined; }
  }

  function zplDe(d: DadosImpressao, danfe: DanfeEtiqueta | null) {
    const et = montarEtiquetaFetelyZpl(d, { faixa: retirada ? FAIXA_RETIRADA : undefined, comServico });
    return danfe ? `${et}\n${montarDanfeEtiquetaZpl(danfe)}` : et;
  }

  function peloNavegador(d: DadosImpressao, danfe: DanfeEtiqueta | null) {
    const ok = retirada ? imprimirEtiquetaRetirada(d, danfe) : imprimirEtiquetaEntrega(dadosEtiqueta(d), danfe);
    if (!ok) toast.error("O navegador bloqueou a janela de impressão. Libere pop-ups para esta página.");
  }

  async function imprimir(semDanfe = false) {
    if (!dados) return;
    setOcupado("imprimir");
    try {
      const danfe = await obterDanfe("imprimir", semDanfe);
      if (danfe === undefined) return;
      const zpl = zplDe(dados, danfe);
      const avisar = (motivo: string) => toast.warning(`Zebra indisponível: ${motivo}`, {
        duration: 15_000,
        action: { label: "Imprimir pelo navegador", onClick: () => peloNavegador(dados, danfe) },
      });
      const disp = await qzDisponivel();
      if (!disp.ok) { avisar(`QZ Tray — ${disp.erro}`); return; }
      const impressora = escolherImpressora(await listarImpressoras());
      if (!impressora) { avisar("nenhuma impressora Zebra encontrada"); return; }
      try { await imprimirZpl(impressora, zpl); }
      catch (e) { avisar(formatError(e)); return; }
      toast.success(blocosCount(zpl) > 1 ? "Etiquetas enviadas para a Zebra" : "Etiqueta enviada para a Zebra");
    } catch (e) {
      toast.error(formatError(e));
    } finally { setOcupado(null); }
  }

  async function abrirPrevia(semDanfe = false) {
    if (!dados) return;
    setOcupado("previa");
    try {
      const danfe = await obterDanfe("previa", semDanfe);
      if (danfe === undefined) return;
      setPrevia({ aberta: true, imgs: [], erro: null, carregando: true });
      try { setPrevia({ aberta: true, imgs: await renderizarZplPng(zplDe(dados, danfe), 100, 150), erro: null, carregando: false }); }
      catch (e) { setPrevia({ aberta: true, imgs: [], erro: formatError(e), carregando: false }); }
    } finally { setOcupado(null); }
  }

  async function abrirPdf(semDanfe = false) {
    if (!dados) return;
    // Reserva a janela no clique (antes de qualquer await) para o navegador não bloquear.
    const janela = window.open("", "_blank");
    if (!janela) { toast.error(POPUP); return; }
    setOcupado("pdf");
    try {
      const danfe = await obterDanfe("pdf", semDanfe);
      if (danfe === undefined) { janela.close(); return; }
      const imgs = await renderizarZplPng(zplDe(dados, danfe), 100, 150);
      const doc = new jsPDF({ unit: "mm", format: [100, 150], orientation: "portrait" });
      imgs.forEach((img, i) => { if (i > 0) doc.addPage([100, 150], "portrait"); doc.addImage(img, "PNG", 0, 0, 100, 150); });
      const url = URL.createObjectURL(doc.output("blob"));
      if (janela.closed) { URL.revokeObjectURL(url); toast.error(POPUP); return; }
      janela.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    } catch (e) {
      janela.close();
      toast.error(formatError(e));
    } finally { setOcupado(null); }
  }

  function refazer(semDanfe: boolean) {
    const acao = falhaDanfe?.acao;
    setFalhaDanfe(null);
    if (acao === "imprimir") void imprimir(semDanfe);
    else if (acao === "previa") void abrirPrevia(semDanfe);
    else if (acao === "pdf") void abrirPdf(semDanfe);
  }

  const off = disabled || !dados || ocupado !== null;
  const icone = (a: Acao, I: typeof Printer) => (ocupado === a || (a === "imprimir" && carregando) ? <Loader2 className="animate-spin" aria-hidden="true" /> : <I aria-hidden="true" />);
  return (
    <>
      <Button size="sm" variant="outline" disabled={off} onClick={() => void imprimir()}>{icone("imprimir", Printer)}{rotulo}</Button>
      <Button size="sm" variant="outline" disabled={off} onClick={() => void abrirPrevia()}>{icone("previa", Eye)}Prévia</Button>
      <Button size="sm" variant="outline" disabled={off} onClick={() => void abrirPdf()}>{icone("pdf", FileText)}Abrir PDF</Button>

      <AlertDialog open={!!falhaDanfe} onOpenChange={(v) => { if (!v) setFalhaDanfe(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Não foi possível ler a DANFE etiqueta</AlertDialogTitle>
            <AlertDialogDescription>Nada foi impresso. A etiqueta precisa da página da DANFE ao final.</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm text-destructive">{falhaDanfe?.erro}</p>
          <AlertDialogFooter>
            <AlertDialogCancel>Fechar</AlertDialogCancel>
            <Button variant="outline" onClick={() => refazer(true)}>{falhaDanfe?.acao === "imprimir" ? "Imprimir sem DANFE" : "Continuar sem DANFE"}</Button>
            <AlertDialogAction onClick={() => refazer(false)}>Tentar de novo</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={previa.aberta} onOpenChange={(v) => setPrevia((p) => ({ ...p, aberta: v }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Prévia da etiqueta {dados?.pedido ?? ""}</DialogTitle>
            <DialogDescription>Como a Zebra vai imprimir (10x15 cm). Nada é impresso nesta prévia.</DialogDescription>
          </DialogHeader>
          {previa.carregando && <div className="flex justify-center py-10"><Loader2 className="animate-spin" aria-hidden="true" /></div>}
          {previa.erro && <p className="text-sm text-destructive">{previa.erro}</p>}
          {!previa.carregando && previa.imgs.length > 0 && (
            <div className="max-h-[70vh] space-y-3 overflow-y-auto">
              {previa.imgs.map((src, i) => (
                <img key={i} src={src} alt={`Página ${i + 1} de ${previa.imgs.length}`} className="mx-auto w-full max-w-xs border bg-card" />
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

const blocosCount = (zpl: string) => (zpl.match(/\^XA/g) ?? []).length;
