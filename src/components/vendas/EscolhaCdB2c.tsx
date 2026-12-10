import { AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useItensB2c, type CentroB2c, type PedidoB2cRow } from "@/hooks/vendas/useB2c";
import { useCoberturaPorCd } from "@/hooks/estoque/useCoberturaPorCd";
import { CdCoberturaTag } from "@/components/estoque/CdCoberturaTag";

/** Cobertura por CD dos itens Shopify do pedido (canal B2C). Informação, não trava. */
export function useCoberturaPedidoB2c(shopifyId: string | null | undefined) {
  const itensQ = useItensB2c(shopifyId ?? null);
  const itens = (itensQ.data ?? []).map((i) => ({ sku: i.sku ?? "", qtd: Number(i.current_quantity ?? i.quantity ?? 0) }));
  return useCoberturaPorCd(itens, "B2C", { enabled: !!shopifyId });
}

/**
 * ENTRADA-B2C-POR-FASES — SISTEMA SUGERE / HUMANO DECIDE.
 * A tag CD-SP do Shopify e a regra de CEP apenas sugerem; quem grava o destino
 * é o operador. Divergir da sugestão pede confirmação, nunca bloqueio.
 */

/** 'XPM-SC' → 'SC' · 'SITE-SP' → 'SP'. Sem lista fixa: lê o próprio código. */
export function abreviarCd(codigo: string | null | undefined, nome?: string | null): string {
  if (codigo) {
    const partes = codigo.split(/[-_/\s]/).filter(Boolean);
    const ultimo = partes[partes.length - 1];
    if (ultimo && ultimo.length <= 3) return ultimo.toUpperCase();
    return codigo;
  }
  return nome?.trim() || "—";
}

/** Nome curto para o toggle: "XPM-SC" · "Site SP" vem do nome da tabela. */
export function nomeCurtoCd(c: CentroB2c): string {
  return c.nome?.trim() || c.codigo;
}

/** Sugestão de CD vinda de vw_b2c_sugestao_cd — olha o estoque, avisa e nunca bloqueia. */
export interface SugestaoCdB2c {
  cd_sugerido_original: string | null;
  cd_sugerido_efetivo: string | null;
  motivo_troca: string | null;
  saldo_por_cd: Record<string, { itens: number; sem_saldo: number; skus: string[] }> | null;
  /** DESPACHAR-JUNTO: CD de um pedido irmão (mesma cliente/endereço) que já tem CD. */
  cd_irmao?: string | null;
  irmao_id_externo?: string | null;
}

interface CelulaProps {
  pedido: PedidoB2cRow;
  centros: CentroB2c[];
  processando: boolean;
  sugestao?: SugestaoCdB2c;
  onEscolher: (pedido: PedidoB2cRow, centro: CentroB2c) => void;
}

/**
 * A tag do Shopify é decisão de fora da nossa casa: entra no selo como está,
 * sem interpretação. CD-SP é a única que a casa conhece — qualquer outra tag
 * aparece crua. Sem tag nenhuma, a sugestão veio do padrão.
 */
function tagDoPedido(pedido: PedidoB2cRow): string | null {
  const bruta = pedido.tag_shopify?.trim();
  if (!bruta) return null;
  const segmentos = bruta
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return segmentos.find((s) => s.toUpperCase().startsWith("CD-")) ?? bruta;
}

/** Selo pequeno da fonte da sugestão — tom de info, monoespaçado: veio de fora. */
function SeloTag({ tag }: { tag: string }) {
  return (
    <span className="rounded border border-info/40 bg-info/10 px-1.5 py-px font-mono text-[10px] leading-4 text-info-strong">
      {tag.startsWith("CD-") ? `tag ${tag}` : tag}
    </span>
  );
}

/** Célula de "Próxima ação" para pedido parado aguardando o destino. */
export function EscolhaCdCelula({ pedido, centros, processando, sugestao, onEscolher }: CelulaProps) {
  // DESPACHAR-JUNTO: o CD do irmão vem pré-selecionado; a escolha continua humana.
  const sugerido = sugestao?.cd_irmao ?? pedido.cd_sugerido;
  const sugeridoCentro = centros.find((c) => c.codigo === sugerido);
  const siglaSugerido = abreviarCd(sugerido, sugeridoCentro?.nome);
  const tag = tagDoPedido(pedido);
  const cobertura = useCoberturaPedidoB2c(pedido.shopify_id);

  return (
    <div className="space-y-1">
      {sugerido ? (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-foreground/80">Sugerido: {siglaSugerido}</span>
          {tag ? (
            <SeloTag tag={tag} />
          ) : (
            <span className="text-muted-foreground">· sem tag (padrão)</span>
          )}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">
          Escolha o CD para liberar a descida
        </div>
      )}
      {sugestao?.cd_irmao && sugestao.irmao_id_externo && (
        <div className="text-[11px] text-info">
          A cliente já tem {sugestao.irmao_id_externo} no {abreviarCd(sugestao.cd_irmao, centros.find((c) => c.codigo === sugestao.cd_irmao)?.nome)}
        </div>
      )}
      {sugestao?.motivo_troca && (
        <div className="text-[11px] text-warning">{sugestao.motivo_troca}</div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {cobertura.isError && (
          <span className="text-[11px] text-destructive" title={(cobertura.error as Error)?.message}>cobertura indisponível</span>
        )}
        {centros.map((c) => {
          const ehSugerido = c.codigo === sugerido;
          const saldoCd = sugestao?.saldo_por_cd?.[c.codigo];
          const semSaldo = Number(saldoCd?.sem_saldo ?? 0);
          return (
            <span key={c.codigo} className="inline-flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={ehSugerido ? "default" : "outline"}
              disabled={processando}
              className="h-7 px-2 text-xs"
              title={semSaldo > 0 ? (saldoCd?.skus ?? []).join(", ") : undefined}
              onClick={(e) => {
                e.stopPropagation();
                onEscolher(pedido, c);
              }}
            >
              {processando && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {nomeCurtoCd(c)}
              {semSaldo > 0 && (
                <span className="ml-1 text-[10px] font-normal text-warning-strong">
                  · sem saldo ({semSaldo})
                </span>
              )}
            </Button>
            <CdCoberturaTag cobertura={cobertura.porCodigo.get(c.codigo)} />
            </span>
          );
        })}
      </div>
      {pedido.divergencia_cep_tag && (
        <div className="text-[11px] text-warning">
          tag sugere {abreviarCd(pedido.cd_sugerido)} · CEP sugere {abreviarCd(pedido.cd_cep_codigo)}
        </div>
      )}
      {Number(pedido.horas_aguardando_cd ?? 0) > 2 && (
        <div className="text-[11px] text-warning-strong">
          há {Math.floor(Number(pedido.horas_aguardando_cd))}h sem CD
        </div>
      )}
    </div>
  );
}

interface CelulaCdProps {
  pedido: PedidoB2cRow;
}

/** Coluna CD — mostra o CD efetivo, com o tom apagado quando é inferido. */
export function CelulaCdEfetivo({ pedido }: CelulaCdProps) {
  const sigla = abreviarCd(pedido.cd_efetivo_codigo, pedido.cd_efetivo_nome);
  const inferido = pedido.cd_efetivo_fonte === "historico";

  if (!pedido.cd_efetivo_codigo && !pedido.cd_efetivo_nome) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  return (
    <div className="flex items-center gap-1">
      {inferido ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-xs text-muted-foreground/60">{sigla}</span>
          </TooltipTrigger>
          <TooltipContent>Inferido: só a XPM operou até 19/09/2026</TooltipContent>
        </Tooltip>
      ) : (
        <span className="text-xs">{sigla}</span>
      )}
      {pedido.divergencia_fiscal && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex text-warning">
              <AlertTriangle className="h-3.5 w-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent>
            NF saiu por CNPJ diferente do CD escolhido — a esteira segue a NF
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

interface BarraProps {
  qtd: number;
  centros: CentroB2c[];
  processando: boolean;
  onEnviar: (centro: CentroB2c) => void;
  onLimpar: () => void;
}

/** Barra de ação em lote para os pedidos marcados. */
export function BarraLoteCd({ qtd, centros, processando, onEnviar, onLimpar }: BarraProps) {
  if (qtd === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
      <span className="text-xs">
        {qtd} pedido{qtd !== 1 ? "s" : ""} selecionado{qtd !== 1 ? "s" : ""}
      </span>
      {centros.map((c) => (
        <Button
          key={c.codigo}
          type="button"
          size="sm"
          variant="outline"
          disabled={processando}
          className="h-7 px-2 text-xs"
          onClick={() => onEnviar(c)}
        >
          {processando && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          Enviar {qtd} pedido{qtd !== 1 ? "s" : ""} para {nomeCurtoCd(c)}
        </Button>
      ))}
      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onLimpar}>
        Limpar seleção
      </Button>
    </div>
  );
}

interface ConfirmaProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sugeridoNome: string | null;
  escolhidoNome: string | null;
  avisoSemSaldo?: string | null;
  onConfirmar: () => void;
}

/** Divergiu da sugestão da fila: confirma, não bloqueia. */
export function ConfirmaCdDivergente({
  open,
  onOpenChange,
  sugeridoNome,
  escolhidoNome,
  avisoSemSaldo,
  onConfirmar,
}: ConfirmaProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirmar {escolhidoNome ?? "o CD escolhido"}?</AlertDialogTitle>
          <AlertDialogDescription>
            Sugerido: {sugeridoNome}. Você escolheu: {escolhidoNome}. Confirma?
          </AlertDialogDescription>
        </AlertDialogHeader>
        {avisoSemSaldo && <p className="text-sm text-warning">{avisoSemSaldo}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirmar}>Confirmar</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface ToggleProps {
  centros: CentroB2c[];
  valor: string;
  onChange: (v: string) => void;
}

/** Toggle Total / CD — filtra a tela inteira por cd_efetivo_codigo. */
export function ToggleCdB2c({ centros, valor, onChange }: ToggleProps) {
  const opcoes = [{ codigo: "todos", rotulo: "Total" }].concat(
    centros.map((c) => ({ codigo: c.codigo, rotulo: nomeCurtoCd(c) })),
  );
  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-border bg-card p-1">
      {opcoes.map((o) => (
        <button
          key={o.codigo}
          type="button"
          onClick={() => onChange(o.codigo)}
          className={cn(
            "rounded px-3 py-1 text-xs font-medium transition-colors",
            valor === o.codigo
              ? "bg-gold-soft text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.rotulo}
        </button>
      ))}
    </div>
  );
}
