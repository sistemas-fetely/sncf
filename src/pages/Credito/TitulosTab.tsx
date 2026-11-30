import { ROTULO_LINK_PIX_COPIADO, urlPaginaPix } from "@/lib/pagamento/linkPix";
import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useEstadoTela } from "@/lib/navegacao/useEstadoTela";
import { useFocoAoVoltar } from "@/lib/navegacao/useFocoAoVoltar";
import { useRestaurarScroll } from "@/lib/navegacao/useRestaurarScroll";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { abrirDetalhe } from "@/lib/navegacao/abrirDetalhe";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useTitulosCobranca,
  tituloEntraNoKpi,
  type TituloCobranca,
} from "@/hooks/credito/useTitulosCobranca";
import { useEnviarEmailBoleto } from "@/hooks/credito/useEnviarEmailBoleto";
import { useEnviarEmailCobranca } from "@/hooks/credito/useEnviarEmailCobranca";
import { ConfirmarEnvioEmailDialog } from "@/components/credito/ConfirmarEnvioEmailDialog";
import { EnviarBoletosAcordoBotao } from "@/components/credito/EnviarBoletosAcordoBotao";
import { useEnviosBoletoTitulo, useHistoricoInstrumento } from "@/hooks/credito/useHistoricoTitulo";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { BotaoGuardado, usePedirAcesso } from "@/components/acesso/BotaoGuardado";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, Copy, ExternalLink, RefreshCw, AlertTriangle, AlertOctagon, ChevronDown, ChevronRight } from "lucide-react";
import { formatCNPJ } from "@/lib/cnpj";
import { apelidoParceiro } from "@/lib/parceiros/nome";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { exportarLista, useListaPaginada, numeroAgregado, gruposAgregado, useDebounceValor, type FiltroLista, type AgregadoLista } from "@/lib/lista/useListaPaginada";
import { useTituloEstadoKpisFiltro } from "@/hooks/financeiro/useTituloEstadoKpis";
import { type TituloSaldo } from "@/hooks/financeiro/useTituloSaldo";
import {
  ValorSaldo,
  BadgeParcelasAcerto,
  BadgeAcerto,
  LinhaTituloPai,
  ComposicaoSaldo,
} from "@/components/financeiro/SaldoTitulo";
import { cn } from "@/lib/utils";
import {
  CabecalhoOrdenavel,
  LINHA_CABECALHO_COLADO,
  type DirecaoOrdenacao,
} from "@/components/tabela/CabecalhoOrdenavel";
import {
  RodapePaginacao,
  lerTamanhoPaginaSalvo,
  type PageSizeOption,
} from "@/components/tabela/RodapePaginacao";
import { BadgeBoletoStatus } from "@/components/credito/BadgeBoletoStatus";
import { AvisoBoletosVivos, BoletoVigenteLinhas } from "@/components/credito/AvisoBoletosVivos";
import { BoletoImprimivelAcoes } from "@/components/credito/BoletoImprimivelAcoes";
import { EsperaRetornoSafra } from "@/components/credito/EsperaRetornoSafra";
import { BadgeStatusGestao } from "@/lib/financeiro/status-gestao";
import { BaixaManualDialog } from "@/components/credito/BaixaManualDialog";
import { RegistrarRecebimentoDialog } from "@/components/financeiro/RegistrarRecebimentoDialog";
import { ConverterTituloHaverDialog } from "@/components/credito/ConverterTituloHaverDialog";
import { ReemitirBoletoDialog } from "@/components/credito/ReemitirBoletoDialog";
import { ProrrogarVencimentoDialog } from "@/components/credito/ProrrogarVencimentoDialog";
import { DeclararCancelamentoDialog } from "@/components/devolucao/DeclararCancelamentoDialog";
import { BaixarPorPerdaDialog } from "@/components/credito/BaixarPorPerdaDialog";
import { RenegociarTituloDialog } from "@/components/credito/RenegociarTituloDialog";
import { CriarAcordoDialog, tituloElegivelAcordo } from "@/components/credito/CriarAcordoDialog";
import { useAcordosTitulos } from "@/hooks/credito/useAcordosTitulos";
import { Checkbox } from "@/components/ui/checkbox";
import { TituloTarefasBloco } from "@/components/credito/TituloTarefasBloco";
import { CartaoTituloBloco } from "@/components/credito/CartaoTituloBloco";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { toast as sonnerToast } from "sonner";
import { useToast } from "@/hooks/use-toast";
import { useHistoricoReguaTitulo } from "@/hooks/credito/useReguaFila";
import type { SubestadoAtraso } from "@/hooks/credito/useTitulosCobranca";
import {
  BadgeRecebimento,
  BadgeInstrumento,
  SeloInadimplente,
  PRAZO_CLASSE_TEXTO,
} from "@/lib/financeiro/eixos-estado";
import { SeloPontualidade } from "@/lib/financeiro/pontualidade";
import { agruparPorPedido, grupoEhUnitario, grupoEstadoDividido, resumoComposicao, type GrupoPedido } from "@/lib/financeiro/agrupar-titulos";
import { useInvalidarRecebivel } from "@/hooks/recebivel/useInvalidarRecebivel";




type TipoFiltro = "todos" | "boleto" | "pix" | "cartao" | "haver" | "troca_mercadoria";

const SUBESTADO_LABEL: Record<string, string> = {
  lembrete_amistoso: "Lembrete amistoso",
  cobranca_ativa: "Cobrança ativa",
  cobranca_formal: "Cobrança formal",
  pre_juridico: "Pré-jurídico",
  notificacao_extrajudicial: "Notificação extrajudicial",
  protesto_solicitado: "Protesto solicitado",
  juridico: "Jurídico",
};

function BadgeSubestado({ sub }: { sub: SubestadoAtraso }) {
  if (!sub || sub === "em_dia") return null;
  return (
    <Badge variant="outline" className="text-[10px]">
      {SUBESTADO_LABEL[sub] ?? sub}
    </Badge>
  );
}


function HistoricoReguaSection({ tituloId }: { tituloId: string }) {
  const { data = [], isLoading } = useHistoricoReguaTitulo(tituloId, 5);
  if (isLoading || data.length === 0) return null;
  return (
    <section>
      <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
        Histórico da régua
      </h4>
      <ul className="space-y-1.5">
        {data.map((h) => (
          <li key={h.id} className="text-xs border-l-2 border-border pl-2">
            <div className="flex items-center gap-2">
              <span className="font-mono">{h.etapa_codigo}</span>
              <Badge variant="secondary" className="text-[10px]">{h.resultado}</Badge>
              {h.canal_efetivo && (
                <span className="text-muted-foreground">{h.canal_efetivo}</span>
              )}
            </div>
            <div className="text-muted-foreground">
              {new Date(h.executada_em).toLocaleString("pt-BR")}
            </div>
            {h.observacao && <div className="text-muted-foreground italic">{h.observacao}</div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const EVENTO_LABEL: Record<string, string> = {
  reemissao_aplicada: "Reemissão aplicada",
  prorrogacao_confirmada: "Prorrogação confirmada",
  prorrogacao_rejeitada: "Prorrogação rejeitada",
  vencimento_alterado: "Vencimento alterado",
  boleto_marcado_vencido: "Boleto marcado vencido",
  boleto_reativado: "Boleto reativado",
};
function ReincidenteBadge({ tituloId }: { tituloId: string }) {
  const { data = [] } = useHistoricoInstrumento(tituloId, 20);
  const count = data.filter((h) => h.evento === "reemissao_aplicada" || h.evento === "prorrogacao_confirmada").length;
  if (count < 2) return null;
  return (
    <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning text-[10px]">
      Reincidente
    </Badge>
  );
}


function EnviosBoletoSection({ pedidoId, tituloId, fallback }: { pedidoId: string | null; tituloId: string; fallback: string | null }) {
  const { data = [] } = useEnviosBoletoTitulo(pedidoId, tituloId);
  if (data.length === 0) {
    return (
      <div className="text-xs text-muted-foreground">
        {fallback
          ? `Boleto enviado em: ${new Date(fallback).toLocaleString("pt-BR")}`
          : "Nenhum envio registrado pelo sistema"}
      </div>
    );
  }
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Envios</div>
      <ul className="space-y-1">
        {data.map((e) => (
          <li key={e.id} className="text-xs border-l-2 border-border pl-2">
            <div>{e.destinatario}</div>
            <div className="text-muted-foreground">
              {new Date(e.enviado_em).toLocaleString("pt-BR")}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HistoricoInstrumentoSection({ tituloId }: { tituloId: string }) {
  const { data = [], isLoading } = useHistoricoInstrumento(tituloId, 8);
  if (isLoading || data.length === 0) return null;
  return (
    <section>
      <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
        Histórico do instrumento
      </h4>
      <ul className="space-y-1.5">
        {data.map((h) => (
          <li key={h.id} className="text-xs border-l-2 border-border pl-2">
            <div className="flex items-center gap-2">
              <span className="font-medium">{EVENTO_LABEL[h.evento] ?? h.evento}</span>
              {h.origem && (
                <span className="text-muted-foreground">· {h.origem}</span>
              )}
            </div>
            {(h.data_anterior || h.data_nova) && (
              <div className="text-muted-foreground">
                {h.data_anterior ? formatDateBR(h.data_anterior) : "—"} → {h.data_nova ? formatDateBR(h.data_nova) : "—"}
              </div>
            )}
            {h.detalhe && <div className="text-muted-foreground italic">{h.detalhe}</div>}
            <div className="text-muted-foreground">
              {new Date(h.created_at).toLocaleString("pt-BR")}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}




function MotivoRejeicaoSafra({ codigo }: { codigo: string }) {
  const { data } = useQuery({
    queryKey: ["safra-motivo-rejeicao", codigo],
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as {
        from: (t: string) => {
          select: (s: string) => {
            eq: (c: string, v: string) => {
              maybeSingle: () => Promise<{ data: { descricao: string; observacao: string | null } | null; error: unknown }>;
            };
          };
        };
      })
        .from("safra_motivos_rejeicao")
        .select("descricao, observacao")
        .eq("codigo", codigo)
        .maybeSingle();
      if (error) return null;
      return data;
    },
    staleTime: 5 * 60_000,
  });
  if (!data) {
    return (
      <div className="text-xs text-destructive">
        Rejeição {codigo}
      </div>
    );
  }
  return (
    <div className="text-xs text-destructive space-y-0.5">
      <div>Rejeição {codigo} — {data.descricao}</div>
      {data.observacao && (
        <div className="text-[11px] text-muted-foreground">{data.observacao}</div>
      )}
    </div>
  );
}

function KpiCard({
  label, qtd, valor, ativo, onClick, tone, labelTooltip, sublinha,
}: {
  label: string;
  qtd: number;
  valor: number;
  ativo: boolean;
  onClick: () => void;
  tone?: "default" | "danger" | "warn";
  labelTooltip?: string;
  sublinha?: string;
}) {
  const toneCls =
    tone === "danger"
      ? "border-destructive/40 text-destructive"
      : tone === "warn"
      ? "border-warning/40 text-warning"
      : "border-border";
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "text-left p-3 rounded-lg border transition-all bg-card hover:bg-muted/40",
        toneCls,
        ativo && "ring-2 ring-foreground/40 bg-muted",
      )}
    >
      {labelTooltip ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="text-xs text-muted-foreground cursor-help">{label}</div>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{labelTooltip}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <div className="text-xs text-muted-foreground">{label}</div>
      )}
      <div className="text-lg font-medium mt-1">{qtd}</div>
      <div className="text-xs text-muted-foreground mt-0.5">{formatBRL(valor)}</div>
      {sublinha && <div className="text-[10px] text-muted-foreground mt-0.5">{sublinha}</div>}
    </button>
  );
}

function tipoLabel(t: string): string {
  const map: Record<string, string> = {
    boleto: "Boleto",
    pix: "PIX (link Safra)",
    cartao: "Cartão",
    cartao_credito: "Cartão",
    cartao_debito: "Cartão",
    cartao_sem_juros: "Cartão s/j",
    haver: "Haver",
    troca_mercadoria: "Troca",
  };
  return map[t] ?? t ?? "—";
}

const TIPOS_FILTRO: TipoFiltro[] = [
  "todos",
  "boleto",
  "pix",
  "cartao",
  "haver",
  "troca_mercadoria",
];

function matchTipo(filtro: TipoFiltro, tipo: string): boolean {
  if (filtro === "todos") return true;
  if (filtro === "cartao") return (tipo ?? "").startsWith("cartao");
  return tipo === filtro;
}

/* ── predicados puros: cada estágio do filtro usa exatamente estes ── */

function matchBusca(t: TituloCobranca, q: string): boolean {
  if (!q) return true;
  const alvo = [
    t.parceiro_razao_social,
    t.parceiro_nome_fantasia,
    t.parceiro_cnpj,
    t.pedido_id_externo,
    t.numero_titulo,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return alvo.includes(q);
}

function matchData(t: TituloCobranca, vencDe: string, vencAte: string): boolean {
  if (vencDe && (t.data_vencimento_atual ?? "") < vencDe) return false;
  if (vencAte && (t.data_vencimento_atual ?? "") > vencAte) return false;
  return true;
}

/** "Todos" LISTA tudo, inclusive encerrados, que seguem fora dos números dos cards. */
function matchCards(t: TituloCobranca, cards: Set<string>, mesAtual: string): boolean {
  if (cards.has("todos")) return true;
  // Terminais que não são dívida: filtro próprio, fora dos KPIs de cobrança.
  if (cards.has("devolvido") && t.status_gestao === "devolvido") return true;
  if (cards.has("baixado_por_perda") && t.status_gestao === "baixado_por_perda") return true;
  const passa =
    (cards.has("a_vencer") && t.status_gestao === "a_vencer") ||
    (cards.has("vence_hoje") && t.status_gestao === "vence_hoje") ||
    (cards.has("atrasado") && t.status_gestao === "atrasado") ||
    (cards.has("pago_no_mes") &&
      (t.status_gestao === "pago" ||
        t.status_gestao === "pago_com_atraso" ||
        t.status_gestao === "pago_judicial") &&
      (t.data_pago_efetiva ?? "").slice(0, 7) === mesAtual);
  if (!passa) return false;
  return tituloEntraNoKpi(t);
}



type SelecaoLinha = {
  elegivel: boolean;
  marcado: boolean;
  acordo: string | null;
  bloqueado?: boolean;
  alternar: (v: boolean) => void;
};

function LinhaTitulo({
  t, aninhada, onAbrir, onPedido, saldo, numeroPai, sel,
}: {
  t: TituloCobranca;
  aninhada?: boolean;
  onAbrir: (t: TituloCobranca) => void;
  onPedido: (pedidoId: string) => void;
  saldo?: TituloSaldo;
  numeroPai?: string | null;
  sel?: SelecaoLinha;
}) {
  let liquid: React.ReactNode;
  if (t.data_liquidacao_real) {
    liquid = formatDateBR(t.data_liquidacao_real);
  } else if (t.data_pago_efetiva) {
    liquid = (
      <>
        <div className="text-sm">pago {formatDateBR(t.data_pago_efetiva)}</div>
        {t.data_liquidacao_prevista && (
          <div className="text-[10px] text-muted-foreground">
            prev. {formatDateBR(t.data_liquidacao_prevista)}
          </div>
        )}
      </>
    );
  } else if (t.data_liquidacao_prevista) {
    liquid = (
      <div className="text-sm text-muted-foreground">
        prev. {formatDateBR(t.data_liquidacao_prevista)}
      </div>
    );
  } else {
    liquid = "—";
  }
  const encerrada = t.eixo_status === "cancelado" || t.eixo_status === "devolvido";
  return (
    <TableRow
      data-foco-id={t.id}
      className={cn(
        "cursor-pointer hover:bg-muted/50",
        aninhada && "bg-muted/10",
        encerrada && "opacity-60",
      )}
      onClick={() => onAbrir(t)}
    >
      <TableCell className="w-8" onClick={(e) => e.stopPropagation()}>
        {sel && (
          <Checkbox
            disabled={!sel.elegivel}
            checked={sel.marcado}
            className={cn(sel.bloqueado && "opacity-50 cursor-not-allowed")}
            title={sel.bloqueado ? "Sem permissão (acao.titulo_renegociar) — clique para pedir acesso" : undefined}
            onCheckedChange={(v) => sel.alternar(v === true)}
            aria-label={`Selecionar ${t.numero_titulo}`}
          />
        )}
      </TableCell>
      <TableCell className={cn(aninhada && "pl-10")}>
        <div className="flex items-center gap-2">
          <span className={cn("font-mono text-xs", encerrada && "line-through")}>
            {t.numero_titulo}
          </span>
          {t.eh_entrada && (
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">Entrada</Badge>
          )}
          {sel?.acordo && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-mono">{sel.acordo}</Badge>
          )}
          <BadgeParcelasAcerto saldo={saldo} />
          <BadgeAcerto saldo={saldo} />
        </div>
        <div className="text-xs text-muted-foreground">
          parcela {t.numero_parcela}/{t.total_parcelas}
        </div>
        <LinhaTituloPai saldo={saldo} numeroPai={numeroPai} />
      </TableCell>
      <TableCell>
        {!aninhada && (
          <>
            <p className="text-sm font-medium">{t.parceiro_razao_social ?? "—"}</p>
            {apelidoParceiro(t.parceiro_razao_social, t.parceiro_nome_fantasia) && (
              <p className="text-xs text-muted-foreground truncate">
                {apelidoParceiro(t.parceiro_razao_social, t.parceiro_nome_fantasia)}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t.parceiro_cnpj ? formatCNPJ(t.parceiro_cnpj) : ""}
            </p>
          </>
        )}
      </TableCell>
      <TableCell>
        {aninhada ? null : t.pedido_id_externo ? (
          <button
            onClick={(e) => { e.stopPropagation(); onPedido(t.pedido_id); }}
            className="font-mono text-xs text-primary hover:underline"
          >
            {t.pedido_id_externo}
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-sm">{t.nf_numero ?? "—"}</TableCell>
      <TableCell>
        <Badge variant="outline" className="text-xs">{tipoLabel(t.tipo_pagamento)}</Badge>
      </TableCell>
      <TableCell className={cn("text-sm", PRAZO_CLASSE_TEXTO[t.eixo_prazo] ?? "")}>
        {formatDateBR(t.data_vencimento_atual)}
        {t.dias_atraso > 0 && <div className="text-xs text-destructive">há {t.dias_atraso}d</div>}
      </TableCell>
      <TableCell className="text-sm">{liquid}</TableCell>
      <TableCell className="text-right">
        <ValorSaldo saldo={saldo} valorFace={t.valor_efetivo} />
      </TableCell>
      <TableCell>
        {t.tipo_pagamento === "pix" && t.link_pix_safra ? (
          <div className="flex items-center gap-1">
            <Badge variant="outline" className="text-xs">Link PIX Safra</Badge>
            <Button size="icon" variant="ghost" className="h-7 w-7" title="Copiar link PIX Safra" aria-label="Copiar link PIX Safra" onClick={async (e) => {
              e.stopPropagation();
              if (!t.link_pix_safra) return;
              try { await navigator.clipboard.writeText(t.link_pix_safra); sonnerToast.success("Link copiado. Envie o link ao cliente"); }
              catch { sonnerToast.error("Não foi possível copiar o link"); }
            }}><Copy className="h-3.5 w-3.5" /></Button>
          </div>
        ) : <BadgeInstrumento eixo={t.eixo_instrumento} />}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <BadgeRecebimento eixo={t.eixo_recebimento} compensadoPor={t.compensado_por} />
          {t.eh_inadimplente === true && <SeloInadimplente />}
          <SeloPontualidade
            relogio={t.relogio_pontualidade}
            dias={t.dias_pontualidade}
            aguardandoCredito={t.aguardando_credito}
            statusGestao={t.status_gestao}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}

function LinhaGrupo({
  g, aberto, onToggle, onPedido, selGrupo,
}: {
  g: GrupoPedido;
  aberto: boolean;
  onToggle: () => void;
  onPedido: (pedidoId: string) => void;
  selGrupo?: { habilitado: boolean; bloqueado?: boolean; estado: boolean | "indeterminate"; alternar: (v: boolean) => void };
}) {
  const c = g.cabeca;
  const regerado = g.totalParcelasDeclarado > 0 && g.titulos.length > g.totalParcelasDeclarado;
  return (
    <TableRow data-foco-id={c.id} className="cursor-pointer bg-muted/40 hover:bg-muted/60" onClick={onToggle}>
      <TableCell className="w-8" onClick={(e) => e.stopPropagation()}>
        {selGrupo && (
          <Checkbox
            disabled={!selGrupo.habilitado}
            checked={selGrupo.estado}
            className={cn(selGrupo.bloqueado && "opacity-50 cursor-not-allowed")}
            title={selGrupo.bloqueado ? "Sem permissão (acao.titulo_renegociar) — clique para pedir acesso" : undefined}
            onCheckedChange={(v) => selGrupo.alternar(v === true)}
            aria-label="Selecionar parcelas do pedido"
          />
        )}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5">
          {aberto
            ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
            : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
          <span className="text-xs font-medium">
            {g.titulos.length} parcela{g.titulos.length !== 1 ? "s" : ""}
            {g.totalParcelasDeclarado > 0 ? ` de ${g.totalParcelasDeclarado}` : ""}
          </span>
        </div>
        {regerado && (
          <div className="text-[10px] text-warning pl-5">título regerado</div>
        )}
      </TableCell>
      <TableCell>
        <p className="text-sm font-medium">{c.parceiro_razao_social ?? "—"}</p>
        {apelidoParceiro(c.parceiro_razao_social, c.parceiro_nome_fantasia) && (
          <p className="text-xs text-muted-foreground truncate">
            {apelidoParceiro(c.parceiro_razao_social, c.parceiro_nome_fantasia)}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {c.parceiro_cnpj ? formatCNPJ(c.parceiro_cnpj) : ""}
        </p>
      </TableCell>
      <TableCell>
        {g.pedidoRef && g.pedidoId ? (
          <button
            onClick={(e) => { e.stopPropagation(); onPedido(g.pedidoId ?? ""); }}
            className="font-mono text-xs text-primary hover:underline"
          >
            {g.pedidoRef}
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-sm">{g.nfs.length > 0 ? g.nfs.join(", ") : "—"}</TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-1">
          {g.formas.map((f) => (
            <Badge key={f} variant="outline" className="text-xs">{tipoLabel(f)}</Badge>
          ))}
        </div>
      </TableCell>
      <TableCell className={cn("text-sm", g.atrasoMax > 0 && "text-destructive font-medium")}>
        {g.proximoVencimento ? formatDateBR(g.proximoVencimento) : "—"}
        {g.atrasoMax > 0 && <div className="text-xs text-destructive">há {g.atrasoMax}d</div>}
        {!g.proximoVencimento && (
          <div className="text-[10px] text-muted-foreground">nada em aberto</div>
        )}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">—</TableCell>
      <TableCell className="text-right">
        <div className="font-medium">{formatBRL(g.totalVisivel)}</div>
        <div className="text-[10px] text-muted-foreground">
          {g.ocultos > 0 ? `+${g.ocultos} fora do filtro` : "visível"}
          {g.encerradosVisiveis > 0
            ? ` · ${g.encerradosVisiveis} encerrada${g.encerradosVisiveis !== 1 ? "s" : ""} fora do total`
            : ""}
        </div>
      </TableCell>
      <TableCell>
        {g.instrumentoPrevalente
          ? <BadgeInstrumento eixo={g.instrumentoPrevalente} />
          : <span className="text-xs text-muted-foreground">—</span>}
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <BadgeRecebimento eixo={g.recebimentoPrevalente} />
          {g.temInadimplente && <SeloInadimplente />}
        </div>
        {grupoEstadoDividido(g) && (
          <div className="text-[10px] text-muted-foreground">{resumoComposicao(g)}</div>
        )}
      </TableCell>
    </TableRow>
  );
}

type ColunaTitulos =
  | "titulo" | "cliente" | "pedido" | "nf" | "tipo"
  | "vencimento" | "liquidacao" | "valor" | "instrumento" | "situacao";

const CARDS_PADRAO = "a_vencer,vence_hoje,atrasado";
type OrdenacaoTitulos = { coluna: ColunaTitulos; dir: DirecaoOrdenacao } | null;

/** Vencimento sobe (o mais proximo primeiro); dinheiro e liquidacao descem. */
const DIR_INICIAL_TITULOS: Record<ColunaTitulos, DirecaoOrdenacao> = {
  titulo: "asc", cliente: "asc", pedido: "asc", nf: "asc", tipo: "asc",
  vencimento: "asc", liquidacao: "desc", valor: "desc",
  instrumento: "asc", situacao: "asc",
};

/** Agrupado por pedido, estas duas colunas nao tem valor de grupo: a 1a mostra
 *  "N parcelas de M" e a Liquidacao mostra "—". Ordenar por elas seria mentira. */
const COLUNAS_SO_NA_LISTA_PLANA: ColunaTitulos[] = ["titulo", "liquidacao"];

const CHAVE_PAGINA_TITULOS = "fetely:cobranca:titulos:page-size";

/** VAZIO-VAI-PRO-FIM: celula sem dado nunca ganha primeiro lugar, nos dois sentidos. */
function compararOrdenavel(
  va: string | number | null,
  vb: string | number | null,
  dir: number,
): number {
  if (va == null && vb == null) return 0;
  if (va == null) return 1;
  if (vb == null) return -1;
  if (typeof va === "string" || typeof vb === "string") {
    return String(va).localeCompare(String(vb), "pt-BR", { numeric: true }) * dir;
  }
  return (Number(va) - Number(vb)) * dir;
}

/** Data em milissegundos, ou null quando ausente/invalida. */
function msDe(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

export default function TitulosTab() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const invalidarRecebivel = useInvalidarRecebivel();
  const { toast } = useToast();

  /* SALDO-NAO-SE-CALCULA-NO-FRONT: saldo a receber vem de `vw_titulo_saldo`. */
  const enviarBoleto = useEnviarEmailBoleto();
  const enviarCobranca = useEnviarEmailCobranca();
  const [confirmarEnvioBoleto, setConfirmarEnvioBoleto] = useState<TituloCobranca | null>(null);
  const [confirmarEnvioPix, setConfirmarEnvioPix] = useState<TituloCobranca | null>(null);

  /* TELA-LEMBRA-ONDE-EU-ESTAVA: filtros, ordem e página na URL (prefixo "tit"). */
  const [estTela, setEstTela] = useEstadoTela(
    { cards: CARDS_PADRAO, tipo: "todos", busca: "", vencDe: "", vencAte: "", agrupado: true, ordem: "", pagina: 1 },
    { prefixo: "tit", replaceKeys: ["busca"] },
  );
  const cardsAtivos = useMemo(
    () => new Set(estTela.cards === "nenhum" ? [] : estTela.cards.split(",").filter(Boolean)),
    [estTela.cards],
  );
  const setCardsAtivos = (fn: (prev: Set<string>) => Set<string>) => {
    const n = fn(cardsAtivos);
    setEstTela({ cards: n.size === 0 ? "nenhum" : [...n].join(",") });
  };
  const tipoFiltro = estTela.tipo as TipoFiltro;
  const setTipoFiltro = (v: TipoFiltro) => setEstTela({ tipo: v });
  const busca = estTela.busca;
  const setBusca = (v: string) => setEstTela({ busca: v });
  const vencDe = estTela.vencDe;
  const setVencDe = (v: string) => setEstTela({ vencDe: v });
  const vencAte = estTela.vencAte;
  const setVencAte = (v: string) => setEstTela({ vencAte: v });
  const [detalhe, setDetalhe] = useState<TituloCobranca | null>(null);
  const [params, setParams] = useSearchParams();
  const tituloDaUrl = params.get("titulo");
  const [baixando, setBaixando] = useState<TituloCobranca | null>(null);
  const [convertendo, setConvertendo] = useState<TituloCobranca | null>(null);
  const [reemitindo, setReemitindo] = useState<TituloCobranca | null>(null);
  const [cancelandoReemissao, setCancelandoReemissao] = useState<TituloCobranca | null>(null);
  const [prorrogando, setProrrogando] = useState<TituloCobranca | null>(null);
  const [cancelandoPedido, setCancelandoPedido] = useState<TituloCobranca | null>(null);
  const [devolvendo, setDevolvendo] = useState<TituloCobranca | null>(null);
  const [devolvendoParcial, setDevolvendoParcial] = useState<TituloCobranca | null>(null);
  const [baixandoPerda, setBaixandoPerda] = useState<TituloCobranca | null>(null);
  const [renegociando, setRenegociando] = useState<TituloCobranca | null>(null);
  const [selecaoAcordo, setSelecaoAcordo] = useState<Set<string>>(new Set());
  const [acordoModal, setAcordoModal] = useState<{ titulos: TituloCobranca[]; marcados: string[] } | null>(null);
  const { data: acordosPorTitulo } = useAcordosTitulos();
  const agrupado = estTela.agrupado;
  const setAgrupado = (v: boolean) => setEstTela({ agrupado: v });
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  const ordenacao: OrdenacaoTitulos = useMemo(() => {
    const [coluna, dir] = estTela.ordem.split(":");
    return coluna && (dir === "asc" || dir === "desc") ? { coluna: coluna as ColunaTitulos, dir } : null;
  }, [estTela.ordem]);
  const setOrdenacao = (v: OrdenacaoTitulos | ((a: OrdenacaoTitulos) => OrdenacaoTitulos)) => {
    const n = typeof v === "function" ? v(ordenacao) : v;
    setEstTela({ ordem: n ? `${n.coluna}:${n.dir}` : "" });
  };
  const pagina = estTela.pagina;
  const setPagina = (n: number) => setEstTela({ pagina: n });
  const [tamanhoPagina, setTamanhoPagina] = useState(() =>
    lerTamanhoPaginaSalvo(CHAVE_PAGINA_TITULOS),
  );

  const mesAtual = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const buscaEfetiva = useDebounceValor(busca);
  const encerrados = ["cancelado", "cancelado_recuperacao", "devolvido", "baixado_por_perda", "renegociado"];
  const vivo: FiltroLista[] = [{ c: "status_real", op: "nin", v: encerrados }];
  const pagos: FiltroLista[] = [{ c: "status_gestao", op: "in", v: ["pago", "pago_com_atraso", "pago_judicial"] }, { c: "data_pago_efetiva", op: "gte", v: mesAtual + "-01" }];
  const baseFiltros: FiltroLista[] = [];
  if (tipoFiltro !== "todos") baseFiltros.push({ c: "tipo_pagamento", op: tipoFiltro === "cartao" ? "ilike" : "eq", v: tipoFiltro === "cartao" ? "cartao%" : tipoFiltro });
  if (vencDe) baseFiltros.push({ c: "data_vencimento_atual", op: "gte", v: vencDe });
  if (vencAte) baseFiltros.push({ c: "data_vencimento_atual", op: "lte", v: vencAte });
  const pagosNoMesQ = useQuery({ queryKey: ["lista", "vw_titulos_cobranca_lista", "pagos-mes", mesAtual],
    enabled: cardsAtivos.has("pago_no_mes"),
    queryFn: () => exportarLista<{ id: string }>({ relacao: "vw_titulos_cobranca_lista", colunas: ["id"], filtros: [...vivo, ...pagos] }),
  });
  const cardFiltros: FiltroLista[] = cardsAtivos.has("todos") ? [] : cardsAtivos.size === 0 ? [{ c: "id", op: "in", v: [] }] : [{ op: "or", v: [...cardsAtivos].map(card => card === "pago_no_mes"
    ? { c: "id", op: "in", v: (pagosNoMesQ.data ?? []).map(t => t.id) }
    : { c: "status_gestao", op: "eq", v: card }) }];
  const filtros = [...baseFiltros, ...cardFiltros];
  const pares = (id: string, onde: FiltroLista[], ignorar: string[] = ["*"], por?: string[]): AgregadoLista[] => [
    { id: id + "Qtd", fn: "count", onde, ignorar, por }, { id: id + "Valor", fn: "sum", c: "valor_efetivo", onde, ignorar, por },
  ];
  const agregados: AgregadoLista[] = [
    ...pares("total", [...baseFiltros, ...vivo]),
    ...["a_vencer", "vence_hoje", "atrasado"].flatMap(status => pares(status, [...baseFiltros, ...vivo, { c: "status_gestao", op: "eq", v: status }])),
    ...pares("pagoNoMes", [...baseFiltros, ...vivo, ...pagos]),
    ...pares("pagoNoMesAguardando", [...baseFiltros, ...vivo, ...pagos, { c: "aguardando_credito", op: "is_true" }]),
    ...["devolvido", "baixado_por_perda"].flatMap(status => pares(status, [...baseFiltros, { c: "status_gestao", op: "eq", v: status }])),
    { id: "rodape", fn: "sum", c: "valor_rodape" }, { id: "linhas", fn: "count" },
    ...TIPOS_FILTRO.map(tipo => ({ id: "tipo:" + tipo, fn: "count" as const, ignorar: ["tipo_pagamento"], onde: [...vivo, ...(tipo === "todos" ? [] : [{ c: "tipo_pagamento", op: tipo === "cartao" ? "ilike" as const : "eq" as const, v: tipo === "cartao" ? "cartao%" : tipo }])] })),
  ];
  const resumoQ = useListaPaginada({ relacao: "vw_titulos_cobranca_lista", filtros: baseFiltros, busca: buscaEfetiva, tamanho: 1,
    agregados: agregados.filter(a => a.ignorar?.includes("*")).map(a => ({ ...a, ignorar: undefined })) });
  const colunasOrdem: Record<ColunaTitulos, string> = { titulo: "numero_titulo", cliente: "parceiro_razao_social", pedido: "pedido_id_externo", nf: "nf_numero", tipo: "tipo_pagamento", vencimento: "data_vencimento_atual", liquidacao: "data_liquidacao_real", valor: "valor_efetivo", instrumento: "eixo_instrumento", situacao: "eixo_recebimento" };
  const lista = useTitulosCobranca({ filtros, busca: buscaEfetiva, agrupar: agrupado ? "grupo_chave" : undefined, pagina, tamanho: tamanhoPagina,
    ordem: [{ c: ordenacao ? colunasOrdem[ordenacao.coluna] : "data_vencimento_atual", dir: ordenacao?.dir ?? "asc" }], agregados });
  const titulos = lista.data?.linhas ?? [];
  const universo = titulos;
  const isLoading = lista.isLoading;
  const ag = { ...lista.data?.agregados, ...resumoQ.data?.agregados };
  const par = (id: string) => ({ qtd: numeroAgregado(ag, id + "Qtd"), valor: numeroAgregado(ag, id + "Valor") });
  const kpis = { total: par("total"), aVencer: par("a_vencer"), venceHoje: par("vence_hoje"), atrasado: par("atrasado"), pagoNoMes: par("pagoNoMes"), pagoNoMesAguardando: par("pagoNoMesAguardando") };
  const kpisTerminais = { devolvido: par("devolvido"), baixado_por_perda: par("baixado_por_perda") };
  const contagemTipos = Object.fromEntries(TIPOS_FILTRO.map(t => [t, numeroAgregado(ag, "tipo:" + t)]));
  const numerosPorId = new Map(titulos.map(t => [t.id, t.numero_titulo]));
  const saldoIds = [...new Set([...titulos.map(t => t.id), ...(detalhe ? [detalhe.id] : [])])];
  const saldosQ = useQuery({ queryKey: ["lista", "vw_titulos_cobranca_lista", "saldos", saldoIds], enabled: saldoIds.length > 0,
    queryFn: async () => {
      const linhas: TituloSaldo[] = [];
      for (let i = 0; i < saldoIds.length; i += 100) {
        const { data, error } = await supabase.from("vw_titulo_saldo" as never).select("*").in("titulo_id", saldoIds.slice(i, i + 100));
        if (error) throw error;
        linhas.push(...(data ?? []) as unknown as TituloSaldo[]);
      }
      return new Map(linhas.map(l => [l.titulo_id, l]));
    },
  });
  const saldosPorTitulo = saldosQ.data ?? new Map<string, TituloSaldo>();
  const chaves = [...new Set(titulos.map(t => t.grupo_chave))];
  const universoQ = useListaPaginada({ relacao: "vw_titulos_cobranca_lista", tamanho: 1, filtros: [{ c: "id", op: "in", v: [] }],
    agregados: [{ id: "universo", fn: "count", por: ["grupo_chave"], ignorar: ["*"], onde: [{ c: "grupo_chave", op: "in", v: chaves }] }] }, { enabled: chaves.length > 0 });
  const universoContagem = new Map(gruposAgregado(universoQ.data?.agregados, "universo").map(g => [String(g.grupo_chave), Number(g.valor ?? 0)]));
  const saldoAberto = (t: TituloCobranca) =>
    Number(t.valor_rodape ?? 0);
  const selecaoLista = titulos.filter((t) => selecaoAcordo.has(t.id));
  const clientesSelecao = new Set(selecaoLista.map((t) => t.parceiro_id)).size;
  const permAcordo = usePedirAcesso("acao.titulo_renegociar", "Selecionar títulos para acordo");
  const semPermAcordo = !permAcordo.carregando && !permAcordo.permitido;
  const selDe = (t: TituloCobranca): SelecaoLinha => ({
    elegivel: tituloElegivelAcordo(t) && !permAcordo.carregando,
    marcado: selecaoAcordo.has(t.id),
    acordo: acordosPorTitulo?.get(t.id) ?? null,
    bloqueado: semPermAcordo,
    alternar: (v) => semPermAcordo ? void permAcordo.pedir() : setSelecaoAcordo((s) => {
      const n = new Set(s);
      if (v) n.add(t.id); else n.delete(t.id);
      return n;
    }),
  });

  const ordenarPor = (coluna: ColunaTitulos) => {
    setOrdenacao((atual) => {
      if (!atual || atual.coluna !== coluna) return { coluna, dir: DIR_INICIAL_TITULOS[coluna] };
      const invertida: DirecaoOrdenacao = atual.dir === "asc" ? "desc" : "asc";
      // Fechou o ciclo: volta a ordem que a consulta entrega.
      return invertida === DIR_INICIAL_TITULOS[coluna] ? null : { coluna, dir: invertida };
    });
  };

  function toggleGrupo(chave: string) {
    setAbertos((prev) => {
      const next = new Set(prev);
      if (next.has(chave)) next.delete(chave);
      else next.add(chave);
      return next;
    });
  }

  const tituloVinculadoQ = useQuery({ queryKey: ["lista", "vw_titulos_cobranca_lista", "vinculado", tituloDaUrl], enabled: !!tituloDaUrl,
    queryFn: async () => {
      const { data, error } = await supabase.from("vw_titulos_cobranca_lista" as never).select("*").eq("id", tituloDaUrl ?? "").maybeSingle();
      if (error) throw error;
      return data as unknown as TituloCobranca | null;
    },
  });
  /* Link vindo de uma tarefa (`?titulo={id}`): abre o drawer do título. */
  useEffect(() => {
    if (!tituloDaUrl || detalhe?.id === tituloDaUrl) return;
    const achado = titulos.find((t) => t.id === tituloDaUrl) ?? tituloVinculadoQ.data;
    if (achado) setDetalhe(achado);
  }, [tituloDaUrl, titulos, detalhe?.id, tituloVinculadoQ.data]);

  // Trocar de modo com uma coluna que so existe na lista plana limparia a ordem
  // sem avisar; melhor soltar a ordenacao explicitamente.
  useEffect(() => {
    if (agrupado && ordenacao && COLUNAS_SO_NA_LISTA_PLANA.includes(ordenacao.coluna)) {
      setOrdenacao(null);
    }
  }, [agrupado, ordenacao]);

  // Primeira renderização (voltando do detalhe) não zera a página da URL.
  const primeiraRender = useRef(true);
  useEffect(() => {
    if (primeiraRender.current) { primeiraRender.current = false; return; }
    setPagina(1);
  }, [busca, vencDe, vencAte, tipoFiltro, estTela.cards, agrupado, estTela.ordem]); // eslint-disable-line react-hooks/exhaustive-deps


  function toggleCard(key: string) {
    setCardsAtivos((prev) => {
      // "Todos" é modo exclusivo: liga sozinho e apaga o anel dos outros.
      if (key === "todos") {
        return prev.has("todos") ? new Set<string>() : new Set<string>(["todos"]);
      }
      if (prev.has("todos")) return new Set<string>([key]);
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }


  const { kpis: estadoTitulos } = useTituloEstadoKpisFiltro({ relacao: "vw_titulos_cobranca_lista", filtros: baseFiltros, busca: buscaEfetiva });
  const vencidoContabil = estadoTitulos?.vencidoContabil ?? { qtd: 0, valor: 0 };
  const emCarencia = estadoTitulos?.emCarenciaBancaria ?? { qtd: 0, valor: 0 };
  const filtrados = titulos;
  const totalFiltrado = numeroAgregado(ag, "rodape");
  const grupos = agruparPorPedido(filtrados, universo).map(g => ({ ...g, ocultos: Math.max(0, (universoContagem.get(g.chave) ?? g.titulos.length) - g.titulos.length) }));
  const totalUnidades = lista.data?.total ?? 0;
  const totalPaginasTitulos = Math.max(1, Math.ceil(totalUnidades / tamanhoPagina));
  const paginaAtual = Math.min(pagina, totalPaginasTitulos);
  const gruposPagina = grupos;
  const titulosPagina = titulos;

  /* Foco ao voltar: agrupado, a linha visível é a do pedido (cabeça) ou o título único. */
  const idsFocaveis = agrupado
    ? gruposPagina.flatMap((g) => [g.cabeca.id, ...(abertos.has(g.chave) || g.titulos.length === 1 ? g.titulos.map((t) => t.id) : [])])
    : titulosPagina.map((t) => t.id);
  useFocoAoVoltar({ pronto: !isLoading, idsVisiveis: idsFocaveis, focoParam: "tit_foco" });
  useRestaurarScroll(null, !isLoading);

  // 20/10/2026 (PIX): vw_titulos_cobranca não traz pix_token; busca numa única query
  // para os títulos PIX listados e copia a página pública /pagar/:token quando houver.
  const idsPix = universo.filter((t) => t.tipo_pagamento === "pix").map((t) => t.id).sort();
  const pixTokensQ = useQuery({
    queryKey: ["titulos-pix-token", idsPix],
    enabled: idsPix.length > 0,
    queryFn: async () => {
      const mapa = new Map<string, string>();
      for (let i = 0; i < idsPix.length; i += 300) {
        const { data, error } = await supabase.from("titulo_a_receber")
          .select("id, pix_token").in("id", idsPix.slice(i, i + 300)).not("pix_token", "is", null);
        if (error) throw error;
        for (const r of data ?? []) if (r.pix_token) mapa.set(r.id, r.pix_token);
      }
      return mapa;
    },
  });
  async function copiarLinkPix(tituloId: string, link: string) {
    const token = pixTokensQ.data?.get(tituloId);
    if (!token) return copiar(link);
    try {
      await navigator.clipboard.writeText(urlPaginaPix(token));
      toast({ title: ROTULO_LINK_PIX_COPIADO });
    } catch {
      toast({ title: "Falha ao copiar", variant: "destructive" });
    }
  }

  async function copiar(txt: string) {
    try {
      await navigator.clipboard.writeText(txt);
      toast({ title: "Copiado!" });
    } catch {
      toast({ title: "Falha ao copiar", variant: "destructive" });
    }
  }

  // FONTE-UNICA-DO-BOLETO (02/09/2026): reenviar depende do boleto VIGENTE, nao do
  // `boleto_status` do titulo — que fica em `baixa_remessa_gerada` durante a
  // reemissao mesmo havendo boleto novo registrado e pagavel.
  const podeReenviarBoleto = (t: TituloCobranca) =>
    t.tipo_pagamento === "boleto" && t.boleto_vigente?.enviavel === true;

  const erroLista = lista.error ?? resumoQ.error ?? universoQ.error ?? pagosNoMesQ.error ?? saldosQ.error;
  if (erroLista) return <div className="text-sm text-destructive">{erroLista.message}</div>;

  return (
    <div className="space-y-4">
      {/* KPIs — clicar aplica o recorte */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">

        <KpiCard
          label="A vencer"
          qtd={kpis.aVencer.qtd}
          valor={kpis.aVencer.valor}
          ativo={cardsAtivos.has("a_vencer")}
          onClick={() => toggleCard("a_vencer")}
        />
        <KpiCard
          label="Vence hoje"
          qtd={kpis.venceHoje.qtd}
          valor={kpis.venceHoje.valor}
          ativo={cardsAtivos.has("vence_hoje")}
          onClick={() => toggleCard("vence_hoje")}
          tone="warn"
        />
        {/* VERDADE-UNICA-DO-VENCIDO: número vem de `vw_titulo_estado` (vencido_contabil). */}
        <KpiCard
          label="Vencido (contábil)"
          qtd={vencidoContabil.qtd}
          valor={vencidoContabil.valor}
          ativo={cardsAtivos.has("atrasado")}
          onClick={() => toggleCard("atrasado")}
          tone="danger"
          labelTooltip="A data de vencimento passou, ponto. É a medida contábil (aging, DSO, provisão) — feriado e fim de semana não mudam."
          sublinha={emCarencia.qtd > 0
            ? `dos quais ${emCarencia.qtd} em carência bancária (${formatBRL(emCarencia.valor)})`
            : undefined}
        />
        <KpiCard
          label="Pago no mês"
          qtd={kpis.pagoNoMes.qtd}
          valor={kpis.pagoNoMes.valor}
          ativo={cardsAtivos.has("pago_no_mes")}
          onClick={() => toggleCard("pago_no_mes")}
          labelTooltip="Mede pagamento, não liquidez. Cartão pago e ainda não creditado pela adquirente conta aqui."
          sublinha={kpis.pagoNoMesAguardando.qtd > 0
            ? `dos quais ${formatBRL(kpis.pagoNoMesAguardando.valor)} aguardando crédito`
            : undefined}
        />
        <KpiCard
          label="Todos"
          qtd={kpis.total.qtd}
          valor={kpis.total.valor}
          ativo={cardsAtivos.has("todos")}
          onClick={() => toggleCard("todos")}
        />
      </div>

      {/* Terminais que NÃO são inadimplência — fora dos números de atraso. */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiCard
          label="Devolvido"
          labelTooltip="Mercadoria devolvida pelo cliente. Não é inadimplência."
          qtd={kpisTerminais.devolvido.qtd}
          valor={kpisTerminais.devolvido.valor}
          ativo={cardsAtivos.has("devolvido")}
          onClick={() => toggleCard("devolvido")}
        />
        <KpiCard
          label="Baixado por perda"
          labelTooltip="Título baixado por perda. Não é inadimplência."
          qtd={kpisTerminais.baixado_por_perda.qtd}
          valor={kpisTerminais.baixado_por_perda.valor}
          ativo={cardsAtivos.has("baixado_por_perda")}
          onClick={() => toggleCard("baixado_por_perda")}
        />
      </div>



      {/* Filtro por tipo de pagamento */}
      <div className="flex flex-wrap items-center gap-3">
        {TIPOS_FILTRO.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setTipoFiltro(f)}
            className={cn(
              "text-xs px-3 py-1.5 rounded-full border transition-colors tabular-nums",
              tipoFiltro === f
                ? "bg-foreground text-background border-foreground"
                : "bg-background text-muted-foreground border-border hover:border-foreground/40",
            )}
          >
            {f === "todos" ? "Todos" : tipoLabel(f)} · {contagemTipos[f] ?? 0}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          {([true, false] as const).map((modo) => (
            <button
              key={String(modo)}
              type="button"
              onClick={() => setAgrupado(modo)}
              className={cn(
                "text-xs px-3 py-1.5 rounded-full border transition-colors",
                agrupado === modo
                  ? "bg-foreground text-background border-foreground"
                  : "bg-background text-muted-foreground border-border hover:border-foreground/40",
              )}
            >
              {modo ? "Agrupado por pedido" : "Lista plana"}
            </button>
          ))}
        </div>
      </div>


      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm flex-1 min-w-[240px]">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar por cliente, nome fantasia, CNPJ, pedido ou título..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="pl-10"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Venc. de</span>
          <Input
            type="date"
            value={vencDe}
            onChange={(e) => setVencDe(e.target.value)}
            className="w-40"
          />
          <span className="text-xs text-muted-foreground">até</span>
          <Input
            type="date"
            value={vencAte}
            onChange={(e) => setVencAte(e.target.value)}
            className="w-40"
          />
        </div>
      </div>

      {selecaoLista.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span>
            {selecaoLista.length} título{selecaoLista.length !== 1 ? "s" : ""} ·{" "}
            <b>{formatBRL(selecaoLista.reduce((s, t) => s + saldoAberto(t), 0))}</b> em aberto
          </span>
          {clientesSelecao > 1 && (
            <span className="text-xs text-muted-foreground">Acordo só reúne títulos do mesmo cliente</span>
          )}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelecaoAcordo(new Set())}>Limpar</Button>
            <BotaoGuardado
              slug="acao.titulo_renegociar"
              rotuloAcao="Criar acordo"
              size="sm"
              disabled={clientesSelecao !== 1}
              onClick={() => {
                const pid = selecaoLista[0].parceiro_id;
                setAcordoModal({
                  titulos: titulos.filter((x) => x.parceiro_id === pid && selecaoAcordo.has(x.id)),
                  marcados: selecaoLista.map((x) => x.id),
                });
              }}
            >
              Criar acordo
            </BotaoGuardado>
          </div>
        </div>
      )}

      {/* Tabela */}
      <div className="rounded-md border bg-card">
        <Table containerClassName="overflow-visible">
          <TableHeader>
            <TableRow className={LINHA_CABECALHO_COLADO}>
              <TableHead className="w-8" />
              {agrupado ? (
                <TableHead>Título</TableHead>
              ) : (
                <CabecalhoOrdenavel rotulo="Título" dir={ordenacao?.coluna === "titulo" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("titulo")} />
              )}
              <CabecalhoOrdenavel rotulo="Cliente" dir={ordenacao?.coluna === "cliente" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("cliente")} />
              <CabecalhoOrdenavel rotulo="Pedido" dir={ordenacao?.coluna === "pedido" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("pedido")} />
              <CabecalhoOrdenavel rotulo="NF" dir={ordenacao?.coluna === "nf" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("nf")} />
              <CabecalhoOrdenavel rotulo="Tipo" dir={ordenacao?.coluna === "tipo" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("tipo")} />
              <CabecalhoOrdenavel rotulo="Vencimento" dir={ordenacao?.coluna === "vencimento" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("vencimento")} />
              {agrupado ? (
                <TableHead>Liquidação</TableHead>
              ) : (
                <CabecalhoOrdenavel rotulo="Liquidação" dir={ordenacao?.coluna === "liquidacao" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("liquidacao")} />
              )}
              <CabecalhoOrdenavel rotulo="Valor" className="text-right" alinharDireita dir={ordenacao?.coluna === "valor" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("valor")} />
              <CabecalhoOrdenavel rotulo="Instrumento" dir={ordenacao?.coluna === "instrumento" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("instrumento")} />
              <CabecalhoOrdenavel rotulo="Situação" dir={ordenacao?.coluna === "situacao" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("situacao")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={11} className="py-6">
                  <Skeleton className="h-10 w-full" />
                </TableCell>
              </TableRow>
            )}
            {!isLoading && filtrados.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className="text-center text-muted-foreground py-8">
                  {cardsAtivos.size === 0
                    ? "Nenhum recorte selecionado — clique num card acima."
                    : "Nenhum título encontrado."}

                </TableCell>
              </TableRow>
            )}
            {!isLoading && agrupado && gruposPagina.map((g) => {
              if (grupoEhUnitario(g)) {
                const t0 = g.titulos[0];
                const s0 = saldosPorTitulo.get(t0.id);
                return (
                  <LinhaTitulo
                    key={g.chave}
                    t={t0}
                    saldo={s0}
                    numeroPai={s0?.titulo_pai_id ? numerosPorId.get(s0.titulo_pai_id) ?? null : null}
                    onAbrir={setDetalhe}
                    onPedido={(id) => abrirDetalhe(navigate, location, `/pedidos/${id}`, { label: "Títulos", foco: t0.id, focoParam: "tit_foco" })}
                    sel={selDe(t0)}
                  />
                );
              }
              const aberto = abertos.has(g.chave);
              const elegGrupo = g.titulos.filter(tituloElegivelAcordo);
              const nMarc = elegGrupo.filter((x) => selecaoAcordo.has(x.id)).length;
              return (
                <Fragment key={g.chave}>
                  <LinhaGrupo
                    g={g}
                    aberto={aberto}
                    onToggle={() => toggleGrupo(g.chave)}
                    onPedido={(id) => abrirDetalhe(navigate, location, `/pedidos/${id}`, { label: "Títulos", foco: g.cabeca.id, focoParam: "tit_foco" })}
                    selGrupo={{
                      habilitado: elegGrupo.length > 0 && !permAcordo.carregando,
                      bloqueado: semPermAcordo,
                      estado: nMarc === 0 ? false : nMarc === elegGrupo.length ? true : "indeterminate",
                      alternar: (v) => semPermAcordo ? void permAcordo.pedir() : setSelecaoAcordo((s) => {
                        const n = new Set(s);
                        for (const x of elegGrupo) { if (v) n.add(x.id); else n.delete(x.id); }
                        return n;
                      }),
                    }}
                  />
                  {aberto && g.titulos.map((t) => {
                    const s = saldosPorTitulo.get(t.id);
                    return (
                      <LinhaTitulo
                        key={t.id}
                        t={t}
                        saldo={s}
                        numeroPai={s?.titulo_pai_id ? numerosPorId.get(s.titulo_pai_id) ?? null : null}
                        aninhada
                        onAbrir={setDetalhe}
                        onPedido={(id) => abrirDetalhe(navigate, location, `/pedidos/${id}`, { label: "Títulos", foco: t.id, focoParam: "tit_foco" })}
                        sel={selDe(t)}
                      />
                    );
                  })}
                </Fragment>
              );
            })}
            {!isLoading && !agrupado && titulosPagina.map((t) => {
              const s = saldosPorTitulo.get(t.id);
              return (
                <LinhaTitulo
                  key={t.id}
                  t={t}
                  saldo={s}
                  numeroPai={s?.titulo_pai_id ? numerosPorId.get(s.titulo_pai_id) ?? null : null}
                  onAbrir={setDetalhe}
                  onPedido={(id) => abrirDetalhe(navigate, location, `/pedidos/${id}`, { label: "Títulos", foco: t.id, focoParam: "tit_foco" })}
                  sel={selDe(t)}
                />
              );
            })}
          </TableBody>
        </Table>
      </div>

      <RodapePaginacao
        total={totalUnidades}
        pagina={paginaAtual}
        tamanhoPagina={tamanhoPagina}
        chavePreferencia={CHAVE_PAGINA_TITULOS}
        onPagina={setPagina}
        onTamanhoPagina={(n) => setTamanhoPagina(n as PageSizeOption)}
      />

      <p className="text-xs text-muted-foreground">
        {numeroAgregado(ag, "linhas")} título{numeroAgregado(ag, "linhas") !== 1 ? "s" : ""}
        {agrupado ? ` em ${totalUnidades} pedido${totalUnidades !== 1 ? "s" : ""}` : ""} · {formatBRL(totalFiltrado)}
        {cardsAtivos.has("todos") && (
          <span className="ml-2">
            inclui encerrados (devolvido/cancelado), que não entram nos cards
          </span>
        )}
      </p>

      {/* Drawer detalhe */}
      <Sheet
        open={!!detalhe}
        onOpenChange={(o) => {
          if (o) return;
          setDetalhe(null);
          if (params.get("titulo")) {
            const next = new URLSearchParams(params);
            next.delete("titulo");
            setParams(next, { replace: true });
          }
        }}
      >
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {detalhe && (
            <>
              <SheetHeader>
                <div className="flex items-center justify-between gap-3">
                  <SheetTitle className="font-mono text-base">{detalhe.numero_titulo}</SheetTitle>
                  <div className="flex items-center gap-2">
                    <BadgeParcelasAcerto saldo={saldosPorTitulo.get(detalhe.id)} />
                    <BadgeAcerto saldo={saldosPorTitulo.get(detalhe.id)} />
                    <BadgeInstrumento eixo={detalhe.eixo_instrumento} />
                    <BadgeRecebimento
                      eixo={detalhe.eixo_recebimento}
                      compensadoPor={detalhe.compensado_por}
                    />
                    {detalhe.eh_inadimplente === true && <SeloInadimplente />}


                  </div>
                </div>
                <div className="flex flex-wrap gap-1 pt-1">
                  <BadgeStatusGestao status={detalhe.status_gestao} />
                  <BadgeSubestado sub={detalhe.subestado_atraso} />
                  <SeloPontualidade
                    relogio={detalhe.relogio_pontualidade}
                    dias={detalhe.dias_pontualidade}
                    aguardandoCredito={detalhe.aguardando_credito}
                    statusGestao={detalhe.status_gestao}
                  />
                  {detalhe.titulo_renegociado_origem_id && (
                    <Badge variant="outline" className="text-[10px]">
                      Título renegociado
                    </Badge>
                  )}
                </div>
                <SheetDescription className="text-2xl font-medium text-foreground pt-2">
                  {formatBRL(detalhe.valor_efetivo)}
                </SheetDescription>
              </SheetHeader>

              {detalhe.inconsistencia_pagamento && (
                <Alert className="mt-4 border-destructive/40 bg-destructive/10">
                  <AlertTriangle className="h-4 w-4 !text-destructive" />
                  <AlertDescription className="text-xs text-destructive">
                    ⚠ Inconsistência: este título tem data de pagamento registrada mas não está marcado como pago.
                    Verifique com o financeiro antes de qualquer ação.
                  </AlertDescription>
                </Alert>
              )}

              {detalhe.pausa_regua_automatica && (
                <Alert className="mt-4 border-warning/40 bg-warning/10">
                  <AlertTriangle className="h-4 w-4 !text-warning" />
                  <AlertDescription className="text-xs text-warning flex items-center justify-between gap-2">
                    <span>Régua pausada — título fora da fila automática.</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={async () => {
                        const { data, error } = await (supabase as any).rpc(
                          "despausar_regua_titulo",
                          { p_titulo_id: detalhe.id },
                        );
                        if (error || (data && data.ok === false)) {
                          sonnerToast.error(error?.message ?? data?.erro ?? "Erro ao despausar.");
                          return;
                        }
                        sonnerToast.success("Régua despausada.");
                      }}
                    >
                      Despausar
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              <div className="space-y-4 mt-6 text-sm">

                <section>
                  <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                    Cliente
                  </h4>
                  <p className="font-medium">{detalhe.parceiro_razao_social ?? "—"}</p>
                  {apelidoParceiro(detalhe.parceiro_razao_social, detalhe.parceiro_nome_fantasia) && (
                    <p className="text-xs text-muted-foreground truncate">
                      {apelidoParceiro(detalhe.parceiro_razao_social, detalhe.parceiro_nome_fantasia)}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {detalhe.parceiro_cnpj ? formatCNPJ(detalhe.parceiro_cnpj) : ""}
                  </p>
                  {(() => {
                    const emailCob = detalhe.parceiro_email_cobranca ?? detalhe.parceiro_email;
                    if (!emailCob) return null;
                    return (
                      <div className="mt-2 flex items-center gap-2">
                        <div className="text-xs">
                          <span className="text-muted-foreground">E-mail de cobrança: </span>
                          <span>{emailCob}</span>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          onClick={() => copiar(emailCob)}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                    );
                  })()}
                  {detalhe.pedido_id_externo && (
                    <button
                      onClick={() => abrirDetalhe(navigate, location, `/pedidos/${detalhe.pedido_id}`, { label: "Títulos" })}
                      className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Pedido {detalhe.pedido_id_externo}
                    </button>
                  )}
                </section>

                <ComposicaoSaldo
                  tituloId={detalhe.id}
                  saldo={saldosPorTitulo.get(detalhe.id)}
                />

                <section>
                  <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                    Datas
                  </h4>
                  <dl className="grid grid-cols-2 gap-y-1 gap-x-3 text-xs">
                    <dt className="text-muted-foreground">Vencimento original</dt>
                    <dd>{formatDateBR(detalhe.data_vencimento_original)}</dd>
                    <dt className="text-muted-foreground">Vencimento atual</dt>
                    <dd>{formatDateBR(detalhe.data_vencimento_atual)}</dd>
                    {detalhe.data_pago_efetiva && (
                      <>
                        <dt className="text-muted-foreground">Pago pelo cliente</dt>
                        <dd>{formatDateBR(detalhe.data_pago_efetiva)}</dd>
                      </>
                    )}
                    {(detalhe.data_liquidacao_prevista !== null || detalhe.tipo_pagamento?.startsWith("cartao")) && (
                      <>
                        <dt className="text-muted-foreground">Liquidação prevista</dt>
                        <dd>{formatDateBR(detalhe.data_liquidacao_prevista)}</dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">Liquidação real</dt>
                    <dd>{formatDateBR(detalhe.data_liquidacao_real)}</dd>
                    <dt className="text-muted-foreground">Pago em (banco)</dt>
                    <dd>{formatDateBR(detalhe.data_pagamento_banco)}</dd>
                  </dl>
                </section>

                {detalhe.tipo_pagamento === "boleto" && (
                  <section>
                    <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                      Boleto
                    </h4>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <BadgeBoletoStatus
                          status={detalhe.boleto_status}
                          codigoRejeicao={detalhe.boleto_codigo_rejeicao}
                        />
                        <BadgeConciliacaoExtrato tituloId={detalhe.id} statusReal={detalhe.status_real} />
                        <ReincidenteBadge tituloId={detalhe.id} />
                      </div>
                      {detalhe.boleto_status === "rejeitado" && detalhe.boleto_codigo_rejeicao && (
                        <MotivoRejeicaoSafra codigo={detalhe.boleto_codigo_rejeicao} />
                      )}
                      {/* Exceção instrumentada: rejeição DEPOIS do envio significa
                          cliente com documento inválido na mão. Grita até haver
                          novo boleto registrado. */}
                      {detalhe.boleto_status === "rejeitado" && detalhe.boleto_enviado_em && (
                        <Alert variant="destructive">
                          <AlertOctagon className="h-4 w-4" />
                          <AlertDescription className="text-xs">
                            Boleto já enviado ao cliente foi <strong>REJEITADO</strong> pelo banco
                            {detalhe.boleto_codigo_rejeicao
                              ? ` (motivo ${detalhe.boleto_codigo_rejeicao})`
                              : ""}
                            . O cliente está com um boleto inválido. Reemitir e avisar o cliente.
                          </AlertDescription>
                        </Alert>
                      )}
                      <EsperaRetornoSafra tituloId={detalhe.id} />
                      <AvisoBoletosVivos tituloId={detalhe.id} />
                      <BoletoVigenteLinhas
                        tituloId={detalhe.id}
                        fallbackNossoNumero={detalhe.nosso_numero_seq}
                        onCopiar={copiar}
                      />
                      {/* Cobrança Direta: o beneficiário imprime o boleto. Baixar
                          para conferir e enviar ao cliente são portas separadas. */}
                      <BoletoImprimivelAcoes
                        tituloId={detalhe.id}
                        boletoStatus={detalhe.boleto_status}
                        codigoRejeicao={detalhe.boleto_codigo_rejeicao}
                        linhaDigitavel={
                          detalhe.boleto_vigente?.linha_digitavel ?? detalhe.linha_digitavel
                        }
                        codigoBarras={detalhe.boleto_vigente?.codigo_barras ?? null}
                        enviando={enviarBoleto.isPending}
                        onEnviar={() => setConfirmarEnvioBoleto(detalhe)}
                      />
                      <EnviarBoletosAcordoBotao
                        tituloId={detalhe.id}
                        emailPadrao={detalhe.parceiro_email_cobranca ?? detalhe.parceiro_email ?? null}
                      />
                      <EnviosBoletoSection
                        pedidoId={detalhe.pedido_id}
                        tituloId={detalhe.id}
                        fallback={detalhe.boleto_enviado_em}
                      />
                      {detalhe.boleto_status === "baixa_solicitada" && detalhe.reemissao_nova_data && (
                        <Alert className="border-warning/40 bg-warning/10 text-warning">
                          <AlertTriangle className="h-4 w-4 !text-warning" />
                          <AlertDescription className="text-xs space-y-2">
                            <div>
                              <span className="font-medium">Reemissão agendada</span> — novo vencimento{" "}
                              {formatDateBR(detalhe.reemissao_nova_data)}
                              {detalhe.reemissao_novo_valor != null
                                ? `, novo valor ${formatBRL(detalhe.reemissao_novo_valor)}`
                                : ""}
                              . Gere a remessa de baixa na aba Banco para efetivar.
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => setCancelandoReemissao(detalhe)}
                            >
                              Cancelar reemissão
                            </Button>
                          </AlertDescription>
                        </Alert>
                      )}
                      {detalhe.reemissao_aplicada_em && (
                        <div className="text-xs text-muted-foreground">
                          Reemitido em{" "}
                          {new Date(detalhe.reemissao_aplicada_em).toLocaleString("pt-BR")}
                          {detalhe.reemissao_motivo ? ` — motivo: ${detalhe.reemissao_motivo}` : ""}
                        </div>
                      )}
                      {detalhe.prorrogacao_nova_data && (
                        <Alert className="border-warning/40 bg-warning/10">
                          <AlertDescription className="text-warning text-xs">
                            Prorrogação para {formatDateBR(detalhe.prorrogacao_nova_data)} pendente
                            {detalhe.prorrogacao_solicitada_em
                              ? " — remessa já enviada ao banco."
                              : " — aguardando geração de remessa."}
                            {!detalhe.prorrogacao_solicitada_em && (
                              <button
                                className="ml-2 underline text-warning text-xs"
                                onClick={async () => {
                                  const { data, error } = await (supabase as any).rpc(
                                    "cancelar_prorrogacao_boleto",
                                    { p_titulo_id: detalhe.id },
                                  );
                                  if (error || (data && data.ok === false)) {
                                    sonnerToast.error(
                                      error?.message ?? data?.erro ?? "Erro ao cancelar prorrogação.",
                                    );
                                    return;
                                  }
                                  sonnerToast.success("Prorrogação cancelada.");
                                }}
                              >
                                Cancelar
                              </button>
                            )}
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>
                  </section>
                )}

                <section>
                  <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                    Valores
                  </h4>
                  <dl className="grid grid-cols-2 gap-y-1 gap-x-3 text-xs">
                    <dt className="text-muted-foreground">Bruto</dt>
                    <dd className="font-mono">{formatBRL(detalhe.valor_bruto)}</dd>
                    <dt className="text-muted-foreground">Juros</dt>
                    <dd className="font-mono">{formatBRL(detalhe.valor_juros)}</dd>
                    <dt className="text-muted-foreground">Multa</dt>
                    <dd className="font-mono">{formatBRL(detalhe.valor_multa)}</dd>
                    <dt className="text-muted-foreground">Desconto</dt>
                    <dd className="font-mono">-{formatBRL(detalhe.valor_desconto)}</dd>
                    <dt className="text-muted-foreground font-medium">Efetivo</dt>
                    <dd className="font-mono font-medium">{formatBRL(detalhe.valor_efetivo)}</dd>
                  </dl>
                </section>

                {(detalhe.tipo_pagamento === "cartao" || detalhe.tipo_pagamento === "pix") && detalhe.status_real === "aberto" && (
                  <section>
                    <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">{detalhe.tipo_pagamento === "pix" ? "Link PIX Safra" : "Link de cartão"}</h4>
                    <CartaoTituloBloco tituloId={detalhe.id} tipo={detalhe.tipo_pagamento} />
                  </section>
                )}

                {detalhe.tipo_pagamento === "pix" && (
                  <section>
                    <h4 className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                      PIX
                    </h4>
                    <div className="mt-2">
                      <EnviosBoletoSection
                        pedidoId={detalhe.pedido_id}
                        tituloId={detalhe.id}
                        fallback={detalhe.email_cobranca_enviado_em}
                      />
                    </div>
                  </section>
                )}

                <HistoricoInstrumentoSection tituloId={detalhe.id} />
                <HistoricoReguaSection tituloId={detalhe.id} />

                <TituloTarefasBloco tituloId={detalhe.id} />
              </div>


              <SheetFooter className="mt-6 flex-col gap-2 sm:flex-col">
                {(() => {
                  const estagio = detalhe.pedido_estagio ?? "";
                  const posNF = estagio === "faturado" || estagio === "em_transporte" || estagio === "entregue";
                  const preNF = !!estagio && !posNF;
                  const isTerminal = detalhe.eixo_status === "pago"
                    || detalhe.eixo_status === "compensado"
                    || detalhe.eixo_status === "devolvido"
                    || detalhe.eixo_status === "cancelado";

                  const podeRenegociar = !isTerminal;
                  const podePerda = !isTerminal;

                  return (
                    <>
                      {/* Encerramento por PEDIDO — Pré-NF: Cancelar (afeta pedido inteiro) */}
                      {preNF && !isTerminal && (
                        <Button
                          variant="outline"
                          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setCancelandoPedido(detalhe)}
                        >
                          Cancelar pedido (afeta pedido inteiro)
                        </Button>
                      )}

                      {/* Encerramento por PEDIDO — Pós-NF: Registrar devolução TOTAL */}
                      {posNF && (
                        <Button
                          variant="outline"
                          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setDevolvendo(detalhe)}
                        >
                          Registrar devolução total (pedido inteiro)
                        </Button>
                      )}

                      {/* Devolução PARCIAL — Pós-NF: gera haver, não encerra */}
                      {posNF && (
                        <Button
                          variant="outline"
                          className="border-warning/40 text-warning hover:bg-warning/10 hover:text-warning"
                          onClick={() => setDevolvendoParcial(detalhe)}
                        >
                          Devolução parcial (parte do valor)
                        </Button>
                      )}

                      {/* Encerramento por TÍTULO — Pós-NF: Baixar por perda */}
                      {posNF && (() => {
                        const btn = (
                          <Button
                            variant="outline"
                            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={!podePerda}
                            onClick={() => podePerda && setBaixandoPerda(detalhe)}
                          >
                            Baixar por perda (só este título)
                          </Button>
                        );
                        if (podePerda) return btn;
                        return (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild><span>{btn}</span></TooltipTrigger>
                              <TooltipContent>Só títulos em aberto.</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        );
                      })()}

                      {/* Renegociar — Pós-NF */}
                      {posNF && podeRenegociar && (
                        <BotaoGuardado slug="acao.titulo_renegociar" rotuloAcao="Renegociar"
                          variant="outline" onClick={() => setRenegociando(detalhe)}>
                          Renegociar
                        </BotaoGuardado>
                      )}

                      {tituloElegivelAcordo(detalhe) && (
                        <BotaoGuardado
                          slug="acao.titulo_renegociar"
                          rotuloAcao="Criar acordo com outros títulos do cliente"
                          variant="outline"
                          onClick={() => setAcordoModal({
                            titulos: titulos.filter(
                              (x) => x.parceiro_id === detalhe.parceiro_id && tituloElegivelAcordo(x),
                            ),
                            marcados: [detalhe.id],
                          })}
                        >
                          Criar acordo com outros títulos do cliente
                        </BotaoGuardado>
                      )}

                      {/* Cliente pagou por fora — porta certa: o dinheiro entra na CONTA do
                          cliente e o FIFO do banco abate os títulos abertos. A baixa manual
                          direta no título só sobra para haver/troca, onde não entrou dinheiro. */}
                      {detalhe.eixo_status === "a_vencer" && (() => {
                        const semDinheiro =
                          detalhe.tipo_pagamento === "haver" ||
                          detalhe.tipo_pagamento === "troca_mercadoria";
                        if (semDinheiro) {
                          return (
                            <div className="flex flex-col gap-1">
                              <Button variant="outline" onClick={() => setBaixando(detalhe)}>
                                Baixa manual — {detalhe.tipo_pagamento === "haver" ? "haver" : "troca de mercadoria"}
                              </Button>
                              <p className="text-[10px] text-muted-foreground px-1">
                                Não entrou dinheiro, então não há o que creditar na conta do cliente.
                              </p>
                            </div>
                          );
                        }
                        return (
                          <div className="flex flex-col gap-1">
                            <RegistrarRecebimentoDialog
                              parceiroId={detalhe.parceiro_id}
                              parceiroNome={detalhe.parceiro_razao_social ?? detalhe.parceiro_nome_fantasia ?? null}
                              valorSugerido={detalhe.valor_efetivo}
                            >
                              <Button variant="outline">Cliente pagou — declarar recebimento</Button>
                            </RegistrarRecebimentoDialog>
                            <p className="text-[10px] text-muted-foreground px-1">
                              O valor entra na conta do cliente e abate os títulos abertos
                              automaticamente, do mais antigo para o mais novo.
                            </p>
                          </div>
                        );
                      })()}
                    </>
                  );
                })()}
                {detalhe.tipo_pagamento === "boleto" && (() => {
                  const isVencido = detalhe.boleto_status === "vencido";
                  const isRejeitado = detalhe.boleto_status === "rejeitado";
                  const bloqueado = isVencido || isRejeitado;
                  if (!podeReenviarBoleto(detalhe) && !bloqueado) return null;
                  const tooltipMsg = isVencido
                    ? "Boleto vencido não é pagável — use Reemitir boleto."
                    : isRejeitado
                    ? "Boleto rejeitado pelo banco."
                    : null;
                  const btn = (
                    <Button
                      variant="outline"
                      disabled={bloqueado || enviarBoleto.isPending}
                      onClick={() => !bloqueado && setConfirmarEnvioBoleto(detalhe)}
                    >
                      {enviarBoleto.isPending ? "Enviando..." : "Reenviar boleto por e-mail"}
                    </Button>
                  );
                  if (!tooltipMsg) return btn;
                  return (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild><span>{btn}</span></TooltipTrigger>
                        <TooltipContent>{tooltipMsg}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                })()}
                {detalhe.tipo_pagamento === "pix" && (
                  <Button
                    variant="outline"
                    disabled={!detalhe.link_pagamento || enviarCobranca.isPending}
                    onClick={() => setConfirmarEnvioPix(detalhe)}
                  >
                    {enviarCobranca.isPending ? "Enviando..." : "Enviar cobrança por e-mail"}
                  </Button>
                )}
                {detalhe.tipo_pagamento === "boleto" &&
                  (detalhe.boleto_status === "vencido" || detalhe.boleto_status === "rejeitado") &&
                  detalhe.eixo_status === "a_vencer" && (
                    <Button variant="outline" onClick={() => setReemitindo(detalhe)}>
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Reemitir boleto
                    </Button>
                  )}
                {detalhe.tipo_pagamento === "boleto" &&
                  detalhe.boleto_status === "registrado" &&
                  detalhe.eixo_status === "a_vencer" &&
                  detalhe.prorrogacao_nova_data === null && (
                    <Button variant="outline" onClick={() => setProrrogando(detalhe)}>
                      Prorrogar vencimento
                    </Button>
                  )}
                {(detalhe.eixo_status === "pago" || detalhe.eixo_status === "compensado") && (

                  <Button variant="outline" onClick={() => setConvertendo(detalhe)}>
                    Converter em crédito
                  </Button>
                )}
                {detalhe.pedido_id_externo && (
                  <Button onClick={() => abrirDetalhe(navigate, location, `/pedidos/${detalhe.pedido_id}`, { label: "Títulos" })}>
                    Abrir pedido
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {baixando && (
        <BaixaManualDialog
          titulo={{
            id: baixando.id,
            numero_titulo: baixando.numero_titulo,
            data_vencimento_atual: baixando.data_vencimento_atual,
            valor_bruto: baixando.valor_bruto,
            valor_atual: baixando.valor_efetivo,
            boleto_status: baixando.boleto_status,
          }}
          tipoPagamento={baixando.tipo_pagamento}
          onClose={() => {
            setBaixando(null);
          }}
        />
      )}

      {convertendo && (
        <ConverterTituloHaverDialog
          open={!!convertendo}
          onOpenChange={(v) => {
            if (!v) setConvertendo(null);
          }}
          tituloId={convertendo.id}
          numeroTitulo={convertendo.numero_titulo}
          valor={convertendo.valor_efetivo}
        />
      )}

      {reemitindo && (
        <ReemitirBoletoDialog
          titulo={reemitindo}
          open={!!reemitindo}
          onClose={() => setReemitindo(null)}
        />
      )}

      {prorrogando && (
        <ProrrogarVencimentoDialog
          titulo={prorrogando}
          open={!!prorrogando}
          onClose={() => setProrrogando(null)}
        />
      )}

      {(() => {
        const alvo = cancelandoPedido ?? devolvendo ?? devolvendoParcial;
        return (
          <DeclararCancelamentoDialog
            pedidoId={alvo?.pedido_id ?? undefined}
            open={!!alvo?.pedido_id}
            onOpenChange={(o) => {
              if (!o) {
                setCancelandoPedido(null);
                setDevolvendo(null);
                setDevolvendoParcial(null);
                setDetalhe(null);
              }
            }}
          />
        );
      })()}

      {baixandoPerda && (
        <BaixarPorPerdaDialog
          tituloId={baixandoPerda.id}
          numeroTitulo={baixandoPerda.numero_titulo}
          valor={baixandoPerda.valor_efetivo}
          open={!!baixandoPerda}
          onClose={() => {
            setBaixandoPerda(null);
            setDetalhe(null);
          }}
        />
      )}

      {renegociando && (
        <RenegociarTituloDialog
          titulo={renegociando}
          etapa={null}
          open={!!renegociando}
          onClose={() => {
            setRenegociando(null);
          }}
        />
      )}

      {acordoModal && (
        <CriarAcordoDialog
          open={!!acordoModal}
          titulos={acordoModal.titulos}
          selecionadosIniciais={acordoModal.marcados}
          saldoDe={saldoAberto}
          onClose={() => setAcordoModal(null)}
          onCriado={() => {
            setSelecaoAcordo(new Set());
            setDetalhe(null);
          }}
        />
      )}


      <AlertDialog
        open={!!cancelandoReemissao}
        onOpenChange={(v) => !v && setCancelandoReemissao(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar reemissão?</AlertDialogTitle>
            <AlertDialogDescription>
              O boleto voltará ao status vencido.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!cancelandoReemissao) return;
                const id = cancelandoReemissao.id;
                setCancelandoReemissao(null);
                const { error } = await (supabase as any).rpc("cancelar_reemissao_boleto", {
                  p_titulo_id: id,
                });
                if (error) {
                  sonnerToast.error(error.message ?? "Erro ao cancelar reemissão.");
                  return;
                }
                sonnerToast.success("Reemissão cancelada.");
                setDetalhe(null);
              }}
            >
              Confirmar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {confirmarEnvioBoleto && (
        <ConfirmarEnvioEmailDialog
          open={!!confirmarEnvioBoleto}
          onOpenChange={(v) => !v && setConfirmarEnvioBoleto(null)}
          titulo={confirmarEnvioBoleto}
          emailPadrao={confirmarEnvioBoleto.parceiro_email_cobranca ?? confirmarEnvioBoleto.parceiro_email ?? null}
          loading={enviarBoleto.isPending}
          titleLabel="Reenviar boleto por e-mail"
          onConfirm={(destinatarios) => {
            enviarBoleto.mutate(
              { titulo_id: confirmarEnvioBoleto.id, destinatarios },
              { onSuccess: () => setConfirmarEnvioBoleto(null) },
            );
          }}
        />
      )}

      {confirmarEnvioPix && (
        <ConfirmarEnvioEmailDialog
          open={!!confirmarEnvioPix}
          onOpenChange={(v) => !v && setConfirmarEnvioPix(null)}
          titulo={confirmarEnvioPix}
          emailPadrao={confirmarEnvioPix.parceiro_email_cobranca ?? confirmarEnvioPix.parceiro_email ?? null}
          loading={enviarCobranca.isPending}
          titleLabel="Enviar cobrança por e-mail"
          onConfirm={(destinatarios) => {
            enviarCobranca.mutate(
              { titulo_id: confirmarEnvioPix.id, destinatarios },
              { onSuccess: () => setConfirmarEnvioPix(null) },
            );
          }}
        />
      )}
    </div>
  );
}

function BadgeConciliacaoExtrato({ tituloId, statusReal }: { tituloId: string; statusReal: string }) {
  const isPagoBanco = statusReal === "pago_banco" || statusReal === "pago_banco_com_atraso";
  const { data } = useQuery({
    queryKey: ["conciliacao-extrato-titulo", tituloId],
    enabled: isPagoBanco,
    staleTime: 30_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: tit, error } = await (supabase as any)
        .from("titulo_a_receber")
        .select("movimentacao_baixa_id")
        .eq("id", tituloId)
        .maybeSingle();
      if (error) throw error;
      const movId = (tit as { movimentacao_baixa_id: string | null } | null)?.movimentacao_baixa_id;
      if (!movId) return { conciliado: false };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: mov, error: e2 } = await (supabase as any)
        .from("movimentacoes_bancarias")
        .select("casada_com_id")
        .eq("id", movId)
        .maybeSingle();
      if (e2) throw e2;
      const casada = !!(mov as { casada_com_id: string | null } | null)?.casada_com_id;
      return { conciliado: casada };
    },
  });

  if (!isPagoBanco) return null;
  const conciliado = data?.conciliado;

  if (conciliado) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge className="bg-success text-white hover:bg-success">Conciliado</Badge>
          </TooltipTrigger>
          <TooltipContent>Liquidação batida com o extrato bancário</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
  return (
    <Badge variant="secondary" className="bg-muted text-muted-foreground">
      Aguardando extrato
    </Badge>
  );
}
