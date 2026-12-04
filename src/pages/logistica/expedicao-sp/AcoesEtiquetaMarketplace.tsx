import { useState } from "react";
import { Eye, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { jsPDF } from "jspdf";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatError } from "@/lib/format-error";
import { buscarEtiquetaMarketplace } from "./buscarEtiquetaMarketplace";
import { renderizarZplPng } from "./useMesaSp";

type Acao = "previa" | "pdf";
const POPUP = "O navegador bloqueou a janela. Libere pop-ups para esta página.";

export function AcoesEtiquetaMarketplace({ pedidoId, disabled }: { pedidoId: string; disabled?: boolean }) {
  const [ocupado, setOcupado] = useState<Acao | null>(null);
  const [previa, setPrevia] = useState<{ aberta: boolean; imgs: string[]; erro: string | null; carregando: boolean }>({ aberta: false, imgs: [], erro: null, carregando: false });

  async function abrirPrevia() {
    setOcupado("previa");
    setPrevia({ aberta: true, imgs: [], erro: null, carregando: true });
    try {
      const data = await buscarEtiquetaMarketplace(pedidoId, "ZPL");
      if (data.formato !== "ZPL" || !data.zpl) throw new Error("Bling não retornou ZPL para a prévia.");
      setPrevia({ aberta: true, imgs: await renderizarZplPng(data.zpl, 100, 150), erro: null, carregando: false });
    } catch (e) {
      setPrevia({ aberta: true, imgs: [], erro: formatError(e), carregando: false });
    } finally {
      setOcupado(null);
    }
  }

  async function abrirPdf() {
    // A janela precisa nascer no gesto do clique, antes da chamada ao Bling.
    const janela = window.open("", "_blank");
    if (!janela) { toast.error(POPUP); return; }
    setOcupado("pdf");
    try {
      const data = await buscarEtiquetaMarketplace(pedidoId, "PDF");
      let blob: Blob;
      if (data.formato === "PDF" && data.pdf_base64) {
        const bin = atob(data.pdf_base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: "application/pdf" });
      } else if (data.formato === "ZPL" && data.zpl) {
        const imgs = await renderizarZplPng(data.zpl, 100, 150);
        const doc = new jsPDF({ unit: "mm", format: [100, 150], orientation: "portrait" });
        imgs.forEach((img, i) => { if (i > 0) doc.addPage([100, 150], "portrait"); doc.addImage(img, "PNG", 0, 0, 100, 150); });
        blob = doc.output("blob");
      } else {
        throw new Error("Bling não retornou conteúdo para a etiqueta em PDF.");
      }
      const url = URL.createObjectURL(blob);
      if (janela.closed) { URL.revokeObjectURL(url); toast.error(POPUP); return; }
      janela.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    } catch (e) {
      janela.close();
      toast.error(formatError(e));
    } finally {
      setOcupado(null);
    }
  }

  const off = disabled || ocupado !== null;
  return (
    <>
      <Button type="button" size="sm" variant="outline" disabled={off} onClick={() => void abrirPrevia()}>
        {ocupado === "previa" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Eye aria-hidden="true" />}Prévia
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={off} onClick={() => void abrirPdf()}>
        {ocupado === "pdf" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileText aria-hidden="true" />}Abrir PDF
      </Button>
      <Dialog open={previa.aberta} onOpenChange={(aberta) => setPrevia((atual) => ({ ...atual, aberta }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Prévia da etiqueta do marketplace</DialogTitle>
            <DialogDescription>Como a Zebra vai imprimir (10x15 cm). Nada é impresso nesta prévia.</DialogDescription>
          </DialogHeader>
          {previa.carregando && <div className="flex justify-center py-10"><Loader2 className="animate-spin" aria-hidden="true" /></div>}
          {previa.erro && <p role="alert" className="text-sm text-destructive">{previa.erro}</p>}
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
