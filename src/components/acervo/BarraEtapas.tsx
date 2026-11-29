// Barra de status de processos longos (ler/gerar planilha ML): etapa atual + barra indeterminada; erro em destaque.
import { Alert, AlertDescription } from '@/components/ui/alert';

export function BarraEtapas({ etapa, erro }: { etapa: string | null; erro?: string | null }) {
  if (erro) return <Alert variant="destructive" role="alert"><AlertDescription>{erro}</AlertDescription></Alert>;
  if (!etapa) return null;
  return <div role="status" aria-live="polite" className="space-y-1">
    <div className="text-xs text-muted-foreground">{etapa}</div>
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="absolute inset-y-0 w-1/3 animate-[barra-indet_1.2s_ease-in-out_infinite] rounded-full bg-primary" />
    </div>
    <style>{'@keyframes barra-indet{0%{left:-33%}100%{left:100%}}'}</style>
  </div>;
}
