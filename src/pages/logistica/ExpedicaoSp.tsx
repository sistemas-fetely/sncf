import { CodProduto } from "@/components/produto/CodProduto";
import { BonificacaoProvider, TagBonificadoPedido } from "@/components/pedidos/BonificacaoContexto";
import { SeloPostagem } from '@/components/logistica/SeloPostagem';
import { avisoPostagem } from '@/lib/logistica/agendamentoPostagem';
import { contaARegistrar, ordenarDespachoPorStatus, ordenarFila, seloCorte, seloStatusDespacho } from '@/lib/logistica/prioridadeMesa';
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { filtrarAChegar, rotuloContadorAChegar, type PedidoAChegar } from "./expedicao-sp/aChegar";
import { AlertTriangle, Inbox, Loader2, PackageCheck, Undo2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ehTransferenciaMesa } from "./expedicao-sp/transferenciaInterna";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { abrirDetalhe, useEstadoTela, useFocoAoVoltar } from "@/lib/navegacao";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Card, CardContent } from "@/components/ui/card";
import { EstadoVazio } from "@/components/ui/estado-vazio";
import { Selo } from "@/components/ui/selo";
import { SeloServicoCorreios } from "./expedicao-sp/SeloServicoCorreios";
import { SeloDespachoVD } from "@/components/venda-direta/SeloDespachoVD";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { cn } from "@/lib/utils";
import { fmtDataHora } from "@/lib/data";
import { formatError } from "@/lib/format-error";
import { useIrmaosExpedicao } from "@/hooks/pedidos/useIrmaosExpedicao";
import { caixasColeta, rotuloMesmaCaixa } from "@/lib/logistica/caixasColeta";
import { irmaosAtras, irmaosProntosParaJunto } from "@/lib/pedidos/irmaosExpedicao";
import { IrmaosMesaContext, PainelIrmaosMesa, SeloIrmaoMesa, type IrmaosMesaValor } from "./expedicao-sp/IrmaosMesa";
import { formatBRL } from "@/lib/format-currency";
import { modalDespachoMesa, pedidosColetaMesa } from "@/lib/logistica/coletaMesa";
import { EstacaoConferencia } from "./expedicao-sp/EstacaoConferencia";
import { DespachoB2b } from "./expedicao-sp/DespachoB2b";
import { EstacaoDespacho } from "./expedicao-sp/EstacaoDespacho";
import { EstacaoEmbalagem } from "./expedicao-sp/EstacaoEmbalagem";
import { NfRemessaTi } from "./expedicao-sp/NfRemessaTi";
import { TimelineTransferencia } from "@/components/transferencias/TimelineTransferencia";
import { EstacaoDocumentos } from "./expedicao-sp/EstacaoDocumentos";
import { EstacaoSeparacao } from "./expedicao-sp/EstacaoSeparacao";
import { AguardandoItemMesa, SeloItensFaltantes } from "./expedicao-sp/AguardandoItemMesa";
import { FaixaInstrucaoExpedicao, SeloInstrucaoExpedicao } from "./expedicao-sp/FaixaInstrucaoExpedicao";
import { FaixaTrocaCdPausa } from "@/components/pedidos/TrocaCdAvisos";
import { bloqueiaAvancoInstrucao } from "@/lib/pedidos/instrucaoExpedicao";
import { TrilhaPedido } from "./expedicao-sp/TrilhaPedido";
import { ConfirmacaoMovimentoMesa, MoverPedidoMesa } from "./expedicao-sp/MoverPedidoMesa";
import { podeConfirmarMovimento, respostasMovimento } from "./expedicao-sp/moverMesa";
import { SolicitacaoNf } from "./expedicao-sp/SolicitacaoNf";
import type { GrupoColeta } from "./expedicao-sp/EstacaoDespacho";
import {
  ColunaQuadro,
  pedidoEhB2B, colunasQuadro, tempoParado, CENTRO_SITE_SP,
  embalagemDoPedido, modoEntregaVendaDireta, pedidoEhVendaDireta, rotuloEntregaVendaDireta,
  cepDoEndereco,
  rotuloQuantidadeEdicaoLoja,
  type CancelamentoMesa, type EdicaoLojaMesa, type Estacao, type EventoMesa, type ItemConferido, type PedidoMesa,
} from "./expedicao-sp/tipos";
import {
  useAChegarMesaSp, useAvisoTransportadoraNf, useAguardandoNfMesa, useCancelamentosMesaSp, useEdicoesLojaMesaSp, usePedirNfNovaMesa, useCaixasSugeridas, useChecklistEmbalagem, useDevolverFila, useDespachar, useOrigemPedidoMesa, useDespacharLote, useEmbalar, useEncerrarCancelado, useEventosMesaSp,
  useIdentidadesMesaSp, useImagensProdutosMesa, useItensPedidoMesa, useMarcacoesEmbalagem, useMarcarRotina, useModaisEntrega, useTrocarModal,
  useEntregarTransferenciaMesa, useEtapasMesaSp, useIniciarConferencia, usePedidosMesaSp, usePuxarPedido, useVoltarSeparacao, useRegistrarConferencia, useRegrasModal, useVdModosModal,
} from "./expedicao-sp/useMesaSp";

/**
 * Mesa de Expedição SP — frente `frente-descida-b2c-split-sp`.
 *
 * Operação real: ~10 pedidos/dia, UM operador, uma bancada. Por isso a tela é
 * uma só e o pedido a atravessa: Fila → Separação → Conferência → Embalagem →
 * Despacho. Nada de navegar entre telas com a caixa na mão.
 *
 * FONTE-ÚNICA: estágio macro é `pedidos.estagio`; a sub-estação é derivada do
 * etapa vem PRONTA de `vw_mesa_sp_quadro`. A tela não deriva estação nenhuma —
 * até a entrada em conferência é transição gravada (`fn_mesa_sp_iniciar_conferencia`).
 */

/** Current board modal; packaging keeps only the fallback and measurements. */
function modalDoEmbalado(pedido: PedidoMesa, eventos: EventoMesa[]): string | null {
  return modalDespachoMesa(pedido, embalagemDoPedido(eventos)?.modal ?? null);
}

export default function ExpedicaoSp() {
  const navigate = useNavigate();
  const location = useLocation();
  const aChegarQ = useAChegarMesaSp();
  const pedidosQ = usePedidosMesaSp();
  // TELA-LEMBRA-ONDE-EU-ESTAVA: filtro de CD na URL ("" = Todos; sem CD conta como Site SP).
  const [navMesa, setNavMesa] = useEstadoTela({ cd: "", canal: "", pedido: "" });
  const filtroCd = navMesa.cd;
  const aChegar = useMemo(() => filtrarAChegar(aChegarQ.data ?? [], filtroCd, navMesa.canal), [aChegarQ.data, filtroCd, navMesa.canal]);
  useFocoAoVoltar({ pronto: aChegarQ.isSuccess, idsVisiveis: aChegar.flatMap((p) => p.pedido_id ? [p.pedido_id] : []), focoParam: "a_chegar_foco" });
  // Opções: CDs habilitados em algum canal (centro_canal) do mesmo estabelecimento do Site SP + os que aparecem nos pedidos.
  const cdsMesaQ = useQuery({
    queryKey: ["mesa-sp", "cds-filtro"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sb = supabase as any;
      const { data: cc, error } = await sb.from("centro_canal").select("centro_codigo").eq("habilitado", true);
      if (error) throw error;
      const cods = [...new Set(((cc ?? []) as { centro_codigo: string }[]).map((r) => r.centro_codigo))];
      if (!cods.includes(CENTRO_SITE_SP)) cods.push(CENTRO_SITE_SP);
      const { data: cds, error: e2 } = await sb.from("centro_distribuicao").select("id, codigo, nome, rotulo_curto, centro_fiscal_id").in("codigo", cods);
      if (e2) throw e2;
      const lista = (cds ?? []) as { id: string; codigo: string; nome: string | null; rotulo_curto: string | null; centro_fiscal_id: string | null }[];
      const sp = lista.find((c) => c.codigo === CENTRO_SITE_SP);
      const estabSp = sp ? (sp.centro_fiscal_id ?? sp.id) : null;
      return lista.filter((c) => (c.centro_fiscal_id ?? c.id) === estabSp)
        .map((c) => ({ codigo: c.codigo, rotulo: c.rotulo_curto ?? c.nome ?? c.codigo }));
    },
  });
  const opcoesCd = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cdsMesaQ.data ?? []) m.set(c.codigo, c.rotulo);
    for (const p of pedidosQ.data ?? []) if (p.cd_codigo) m.set(p.cd_codigo, p.cd_rotulo ?? p.cd_codigo);
    for (const p of aChegarQ.data ?? []) if (p.cd_codigo) m.set(p.cd_codigo, p.cd_rotulo ?? p.cd_codigo);
    if (filtroCd && !m.has(filtroCd)) m.set(filtroCd, filtroCd);
    return [...m.entries()].map(([codigo, rotulo]) => ({ codigo, rotulo }));
  }, [pedidosQ.data, aChegarQ.data, filtroCd, cdsMesaQ.data]);
  const pedidos = useMemo(
    () => (pedidosQ.data ?? []).filter((p) => !filtroCd || (p.cd_codigo ?? CENTRO_SITE_SP) === filtroCd).filter((p) => !navMesa.canal || p.canal.toLowerCase() === navMesa.canal),
    [pedidosQ.data, filtroCd, navMesa.canal],
  );
  const eventosQ = useEventosMesaSp(pedidos.map((p) => p.id));
  const identidadesQ = useIdentidadesMesaSp(pedidos.filter((p) => !ehTransferenciaMesa(p.canal)).map((p) => p.id));
  const modaisQ = useModaisEntrega();
  const regrasQ = useRegrasModal();
  const vdModosQ = useVdModosModal();
  const aguardandoNfQ = useAguardandoNfMesa();
  const aguardandoNfPorPedido = useMemo(
    () => new Map((aguardandoNfQ.data ?? []).map((l) => [l.pedido_id, l])),
    [aguardandoNfQ.data],
  );
  const cancelamentosQ = useCancelamentosMesaSp(pedidos.map((p) => p.id));
  const cancelamentos = useMemo(
    () => cancelamentosQ.data ?? new Map<string, CancelamentoMesa>(),
    [cancelamentosQ.data],
  );
  const edicoesQ = useEdicoesLojaMesaSp(pedidos.map((p) => p.id));
  const edicoes = useMemo(
    () => edicoesQ.data ?? new Map<string, EdicaoLojaMesa>(),
    [edicoesQ.data],
  );
  const [devolverAberto, setDevolverAberto] = useState(false);
  const [motivoDevolver, setMotivoDevolver] = useState("");
  const [perguntaDevolver, setPerguntaDevolver] = useState<string | null>(null);
  const [confirmadoDevolver, setConfirmadoDevolver] = useState(false);
  const [encerrarAberto, setEncerrarAberto] = useState(false);

  const [selecionadoId, setSelecionadoId] = useState<string | null>(navMesa.pedido || null);
  const [entregaAberta, setEntregaAberta] = useState(false);
  const [recebidoPor, setRecebidoPor] = useState("");
  const eventosPorPedido = useMemo(() => {
    const mapa = new Map<string, EventoMesa[]>();
    for (const e of eventosQ.data ?? []) {
      const lista = mapa.get(e.pedido_id);
      if (lista) lista.push(e);
      else mapa.set(e.pedido_id, [e]);
    }
    return mapa;
  }, [eventosQ.data]);

  const etapasQ = useEtapasMesaSp();
  // DESPACHAR-JUNTO: irmãos (mesma cliente/endereço/CD) numa leitura em lote.
  const irmaosQ = useIrmaosExpedicao(pedidos.filter((p) => !ehTransferenciaMesa(p.canal)).map((p) => p.id));
  const colunas = useMemo(() => colunasQuadro(etapasQ.data ?? []), [etapasQ.data]);
  /** Etapa de cada pedido: só o que a view devolveu. */
  const estacaoDe = useMemo(
    () => new Map(pedidos.map((p) => [p.id, p.etapa as Estacao])),
    [pedidos],
  );

  /** Agendados: na fila, mas com postagem bloqueada pela view (a data e a liberação vêm do banco). */
  const agendadosFila = pedidos.filter((p) => p.etapa === "fila" && p.postagem_bloqueada === true);
  const fila = ordenarFila(pedidos.filter((p) => p.etapa === "fila" && p.postagem_bloqueada !== true));
  /** "Puxar próximo" pula pedidos que não podem avançar. */
  const proximoDaFila = fila.find((p) => !cancelamentos.has(p.id) && !edicoes.has(p.id)) ?? null;
  const naMesa = pedidos.filter((p) => {
    const estacao = estacaoDe.get(p.id);
    return estacao === "separacao" || estacao === "aguardando_item" || estacao === "conferencia" || estacao === "embalagem" || estacao === "documentos";
  });
  const modalPorCodigo = useMemo(
    () => new Map((modaisQ.data ?? []).map((modal) => [modal.codigo, modal])),
    [modaisQ.data],
  );
  const prontos = pedidos.filter((p) => estacaoDe.get(p.id) === "despacho");
  const entregas = pedidos.filter((p) => ehTransferenciaMesa(p.canal) && p.etapa === "entrega");
  const aguardandoNf = pedidos.filter((p) => estacaoDe.get(p.id) === "aguardando_nf");
  const nfEmitida = pedidos.filter((p) => estacaoDe.get(p.id) === "nf_emitida");
  const aguardandoRetirada = prontos.filter((p) => {
    const codigo = modalDoEmbalado(p, eventosPorPedido.get(p.id) ?? []);
    return codigo ? modalPorCodigo.get(codigo)?.sem_despacho === true : false;
  });
  const prontosDespacho = prontos.filter((p) => !aguardandoRetirada.some((r) => r.id === p.id));

  /** Pedidos da mesa agrupados por estação, na ordem da bancada. */
  const gruposMesa = useMemo(
    () =>
      colunas
        .filter((c) => c.codigo === "separacao" || c.codigo === "aguardando_item" || c.codigo === "conferencia" || c.codigo === "embalagem" || c.codigo === "documentos")
        .map((c) => ({ estacao: c.codigo, rotulo: c.rotulo, doGrupo: naMesa.filter((p) => p.etapa === c.codigo) }))
        .filter(({ doGrupo }) => doGrupo.length > 0),
    [naMesa, colunas],
  );

  // Seleção segue a bancada: o pedido que está na mesa é o pedido da tela.
  useEffect(() => {
    if (selecionadoId && pedidos.some((p) => p.id === selecionadoId)) return;
    setSelecionadoId(naMesa[0]?.id ?? aguardandoRetirada[0]?.id ?? prontosDespacho[0]?.id ?? entregas[0]?.id ?? fila[0]?.id ?? aguardandoNf[0]?.id ?? nfEmitida[0]?.id ?? null);
  }, [pedidos, naMesa, aguardandoRetirada, prontosDespacho, fila, aguardandoNf, nfEmitida, selecionadoId]);

  const selecionado = pedidos.find((p) => p.id === selecionadoId) ?? null;
  const identidadesSelecionado = selecionado ? identidadesQ.data?.get(selecionado.id) : undefined;
  const eventosSelecionado = selecionado ? eventosPorPedido.get(selecionado.id) ?? [] : [];
  const estacaoSelecionada = selecionado ? estacaoDe.get(selecionado.id) ?? "fila" : "fila";
  const selecionadoInterno = ehTransferenciaMesa(selecionado?.canal);
  const selecionadoEhB2B = selecionado ? pedidoEhB2B(selecionado.canal) : false;
  const modalSelecionado = selecionado ? modalDoEmbalado(selecionado, eventosSelecionado) : null;
  const selecionadoCorreios = modalSelecionado != null
    ? modalPorCodigo.get(modalSelecionado)?.exige_etiqueta_correios === true
    : !!selecionado?.servico_correios;
  const selecionadoEhVD = selecionado ? pedidoEhVendaDireta(selecionado.id_externo) : false;
  const modoEntregaSelecionado = selecionadoEhVD ? modoEntregaVendaDireta(selecionado?.endereco_entrega) : null;
  const modalVdSelecionado = modoEntregaSelecionado
    ? vdModosQ.data?.find((item) => item.modo.toLowerCase() === modoEntregaSelecionado)?.modal_codigo ?? null
    : null;
  const cancelamentoSelecionado = selecionado ? cancelamentos.get(selecionado.id) ?? null : null;
  const edicaoSelecionada = selecionado ? edicoes.get(selecionado.id) ?? null : null;
  const bloqueado = cancelamentoSelecionado != null || edicaoSelecionada != null;
  const podeDevolver =
    estacaoSelecionada === "separacao" || estacaoSelecionada === "aguardando_item" || estacaoSelecionada === "conferencia" || estacaoSelecionada === "embalagem";
  const selecionadoAguardandoRetirada = selecionado
    ? aguardandoRetirada.some((pedido) => pedido.id === selecionado.id)
    : false;

  const itensQ = useItensPedidoMesa(selecionado?.id ?? null);
  const avisoNfQ = useAvisoTransportadoraNf(selecionadoInterno ? null : selecionado?.id ?? null);
  // Fotos de conferência visual por SKU — se a leitura falhar, a mesa segue sem fotos.
  const imagensQ = useImagensProdutosMesa(
    (itensQ.data ?? []).map((i) => i.sku).filter((s): s is string => !!s),
  );
  const caixasQ = useCaixasSugeridas(
    selecionado && estacaoSelecionada === "embalagem" ? selecionado.id : null,
  );

  const entregarTi = useEntregarTransferenciaMesa();
  const puxar = usePuxarPedido();
  const conferir = useRegistrarConferencia();
  const embalar = useEmbalar();
  const trocarModal = useTrocarModal();
  const despachar = useDespachar();
  const origemQ = useOrigemPedidoMesa(selecionadoId ?? null);
  const despacharLote = useDespacharLote();
  const devolver = useDevolverFila();
  const encerrar = useEncerrarCancelado();
  const checklistQ = useChecklistEmbalagem();
  // Marcação da rotina é ato gravado: a lista vem do banco DESTE pedido, então
  // trocar de pedido já traz a rotina dele — não há estado de tela para zerar.
  const marcacoesQ = useMarcacoesEmbalagem(selecionado?.id ?? null);
  const marcarRotina = useMarcarRotina();

  /**
   * Fila de coleta: despacho + B2B com NF emitida e embalagem postal, sem cancelamentos,
   * agrupados pelo modal registrado. Correios busca as caixas do dia — por isso
   * a lista não é a do pedido selecionado. Modal desconhecido na dimensão fica
   * num grupo próprio, sem lote: caixa invisível seria pior que caixa estranha.
   */
  const gruposColeta = useMemo<GrupoColeta[]>(() => {
    const porModal = new Map<string, GrupoColeta>();
    const coleta = pedidosColetaMesa(prontosDespacho, nfEmitida,
      (id) => { const p = pedidos.find((pedido) => pedido.id === id); return p ? modalDoEmbalado(p, eventosPorPedido.get(id) ?? []) : null; },
      modaisQ.data ?? [], cancelamentos).filter((p) => !edicoes.has(p.id));
    // MESA-SP-COLETA-IRMAOS: irmão com guia vivo vai na caixa do guia (o banco propaga o despacho).
    const { caixas: soCaixas, juntos } = caixasColeta(coleta, irmaosQ.data ?? new Map());
    for (const p of soCaixas) {
      const emb = embalagemDoPedido(eventosPorPedido.get(p.id) ?? []);
      if (!emb) continue;
      const codigo = modalDoEmbalado(p, eventosPorPedido.get(p.id) ?? []) ?? "SEM_MODAL";
      const dim = (modaisQ.data ?? []).find((m) => m.codigo === codigo) ?? null;
      const grupo = porModal.get(codigo) ?? {
        modalCodigo: codigo,
        modalNome: dim?.nome ?? (codigo === "SEM_MODAL" ? "Modal não registrado" : codigo),
        temRastreioAutomatico: dim?.tem_rastreio_automatico ?? false,
        semDespacho: dim?.sem_despacho ?? false,
        caixas: [],
      };
      grupo.caixas.push({
        pedido_id: p.id,
        id_externo: p.id_externo,
        cliente: p.cliente_nome ?? "cliente sem nome",
        cep: cepDoEndereco(p.endereco_entrega),
        volumes: emb.volumes,
        peso_kg: emb.peso_kg,
        embaladoEm: emb.criado_em,
        juntos: juntos.get(p.id) ?? [],
      });
      porModal.set(codigo, grupo);
    }
    // Quem espera mais tempo primeiro, dentro do grupo e entre grupos.
    const grupos = [...porModal.values()];
    for (const g of grupos) g.caixas.sort((a, b) => a.embaladoEm.localeCompare(b.embaladoEm));
    return grupos.sort((a, b) => a.caixas[0].embaladoEm.localeCompare(b.caixas[0].embaladoEm));
  }, [pedidos, prontosDespacho, nfEmitida, eventosPorPedido, modaisQ.data, cancelamentos, edicoes, irmaosQ.data]);

  const iniciarConferencia = useIniciarConferencia();
  const voltarSeparacao = useVoltarSeparacao();

  async function registrarConferencia(itens: ItemConferido[], ok: boolean, motivo: string | null) {
    if (!selecionado) return;
    const pedidoId = selecionado.id;
    await conferir.mutateAsync(
      { p_pedido_id: pedidoId, p_itens: itens, p_ok: ok, p_motivo: motivo },
    );
  }

  const erro = aChegarQ.error ?? irmaosQ.error ?? pedidosQ.error ?? cdsMesaQ.error ?? eventosQ.error ?? identidadesQ.error ?? modaisQ.error ?? regrasQ.error ?? etapasQ.error ?? vdModosQ.error ?? cancelamentosQ.error ?? edicoesQ.error;

  const irmaosMesa: IrmaosMesaValor = {
    mapa: irmaosQ.data ?? new Map(),
    rotulos: new Map((etapasQ.data ?? []).map((e) => [e.codigo, e.rotulo])),
    abrir: (id) => (pedidos.some((p) => p.id === id) ? setSelecionadoId(id) : navigate(`/pedidos/${id}`)),
  };
  const grupoSelecionado = selecionado ? irmaosMesa.mapa.get(selecionado.id) : undefined;
  const selecionadoVaiJunto = !!grupoSelecionado?.junto_com_guia_id;

  return (
    <BonificacaoProvider ids={[...(pedidosQ.data ?? []).map((p) => p.id), ...aChegar.flatMap((p) => (p.pedido_id ? [p.pedido_id] : []))]}>
    <IrmaosMesaContext.Provider value={irmaosMesa}>
    <PageShell variant="dados">
      <PageHeader
        icone={PackageCheck}
        titulo="Mesa de Expedição SP"
        estado={
          pedidosQ.isLoading || aChegarQ.isLoading
            ? "Carregando a bancada…"
            : `${aChegar.length + agendadosFila.length} a chegar e agendados · ${fila.length} na fila · ${naMesa.length} na mesa · ${pedidos.filter(p => p.etapa === 'aguardando_item').length} ${(colunas.find(c => c.codigo === 'aguardando_item')?.rotulo ?? 'aguardando_item').toLowerCase()} · ${prontosDespacho.length + nfEmitida.length} prontos p/ despacho${contaARegistrar([...prontosDespacho, ...nfEmitida]) ? ` (${contaARegistrar([...prontosDespacho, ...nfEmitida])} a registrar)` : ""} · ${aguardandoRetirada.length} aguardando retirada · ${aguardandoNf.length} aguardando NF · ${entregas.length} para entrega`
        }
      />

      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">CD</span>
        <Select value={filtroCd || "__todos"} onValueChange={(v) => setNavMesa({ cd: v === "__todos" ? "" : v })}>
          <SelectTrigger className="h-8 w-[160px]" aria-label="Filtrar por CD"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__todos">Todos</SelectItem>
            {opcoesCd.map((o) => <SelectItem key={o.codigo} value={o.codigo}>{o.rotulo}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={navMesa.canal || "__todos"} onValueChange={(v) => setNavMesa({ canal: v === "__todos" ? "" : v })}>
          <SelectTrigger className="h-8 w-[180px]" aria-label="Filtrar por canal"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="__todos">Todos os canais</SelectItem><SelectItem value="b2c">B2C</SelectItem><SelectItem value="b2b">B2B</SelectItem><SelectItem value="interno">Transferências</SelectItem></SelectContent>
        </Select>
      </div>

      {/* Quadro da bancada: uma coluna por etapa ativa de `mesa_sp_etapa`. */}
      <QuadroBancada
        aChegar={aChegar}
        agendadosFila={agendadosFila}
        aChegarCarregando={aChegarQ.isLoading}
        aChegarErro={aChegarQ.error}
        onAbrirAChegar={(id) => abrirDetalhe(navigate, location, `/pedidos/${id}`, { foco: id, focoParam: "a_chegar_foco", label: "Mesa de Expedição SP" })}
        colunas={colunas}
        pedidos={pedidos}
        cancelamentos={cancelamentos}
        edicoes={edicoes}
        selecionadoId={selecionadoId}
        onSelecionar={setSelecionadoId}
      />

      {erro && (
        <div className="flex items-start gap-2 rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive-strong">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {formatError(erro)}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(200px,20%)_minmax(0,1fr)_minmax(220px,20%)]">
        {/* ── Coluna 1: fila de entrada e pedidos já na bancada ───────────── */}
        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="space-y-3 p-4">
              <p className="text-sm font-medium">Fila · {fila.length}</p>

              {pedidosQ.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : fila.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum pedido aguardando — pedidos da matriz SP aparecem aqui.
                </p>
              ) : (
                <>
                  <ul className="space-y-2">
                    {fila.map((p) => (
                      <li key={p.id}>
                        <LinhaPedido
                          pedido={p}
 cancelamento={cancelamentos.get(p.id)} edicao={edicoes.get(p.id)}
                          ativo={p.id === selecionadoId}
                          rotulo="na fila"
                          onSelecionar={() => setSelecionadoId(p.id)}
                        />
                      </li>
                    ))}
                  </ul>
                  <Button
                    className="w-full"
                    onClick={() => proximoDaFila && puxar.mutate({ p_pedido_id: proximoDaFila.id })}
                    disabled={puxar.isPending || !proximoDaFila}
                  >
                    {puxar.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                    Puxar próximo
                  </Button>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 p-4">
              <p className="text-sm font-medium">Na mesa · {naMesa.length}</p>
              {naMesa.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Bancada livre. Puxe o próximo da fila para começar.
                </p>
              ) : (
                <div className="space-y-3">
                  {gruposMesa.map(({ estacao, rotulo, doGrupo }) => (
                    <div key={estacao} className="space-y-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        {rotulo} · {doGrupo.length}
                      </p>
                      <ul className="space-y-2">
                        {doGrupo.map((p) => (
                          <li key={p.id}>
                            <LinhaPedido
                              pedido={p}
 cancelamento={cancelamentos.get(p.id)} edicao={edicoes.get(p.id)}
                              ativo={p.id === selecionadoId}
                              onSelecionar={() => setSelecionadoId(p.id)}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {aguardandoRetirada.length > 0 && <Card>
            <CardContent className="space-y-3 p-4">
              <p className="text-sm font-medium">Aguardando retirada · {aguardandoRetirada.length}</p>
              <ul className="space-y-2">
                {aguardandoRetirada.map((p) => (
                  <li key={p.id}>
                    <LinhaPedido pedido={p} cancelamento={cancelamentos.get(p.id)} edicao={edicoes.get(p.id)} ativo={p.id === selecionadoId} rotulo="balcão" onSelecionar={() => setSelecionadoId(p.id)} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>}

          <Card>
            <CardContent className="space-y-3 p-4">
              <p className="text-sm font-medium">
                {colunas.find((c) => c.codigo === "aguardando_nf")?.rotulo ?? "aguardando_nf"} · {aguardandoNf.length}
              </p>
              {aguardandoNfQ.isError && (
                <p className="text-xs text-destructive">{formatError(aguardandoNfQ.error)}</p>
              )}
              {aguardandoNf.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum B2B embalado aguardando NF.</p>
              ) : (
                <ul className="space-y-2">
                  {aguardandoNf.map((p) => {
                    const emb = embalagemDoPedido(eventosPorPedido.get(p.id) ?? []);
                    return (
                      <li key={p.id} className="space-y-1.5">
                        <LinhaPedido
                          pedido={p}
                          cancelamento={cancelamentos.get(p.id)} edicao={edicoes.get(p.id)}
                          ativo={p.id === selecionadoId}
                          rotulo={medidasColeta(emb?.volumes ?? null, emb?.peso_kg ?? null)}
                          onSelecionar={() => setSelecionadoId(p.id)}
                        />
                        {!ehTransferenciaMesa(p.canal) && <div className="pl-2">
                          <SolicitacaoNf linha={aguardandoNfPorPedido.get(p.id)} compacto />
                        </div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {entregas.length > 0 && <Card><CardContent className="space-y-3 p-4"><p className="text-sm font-medium">Entrega · {entregas.length}</p>{entregas.map((p) => <LinhaPedido key={p.id} pedido={p} ativo={p.id === selecionadoId} onSelecionar={() => setSelecionadoId(p.id)} />)}</CardContent></Card>}
          <Card>
            <CardContent className="space-y-3 p-4">
              <p className="text-sm font-medium">
                Prontos p/ despacho · {prontosDespacho.length + nfEmitida.length}
              </p>
              {nfEmitida.length > 0 && (
                <ul className="space-y-2">
                  {nfEmitida.map((p) => {
                    const emb = embalagemDoPedido(eventosPorPedido.get(p.id) ?? []);
                    const nf = identidadesQ.data?.get(p.id)?.nf_refs;
                    return (
                      <li key={p.id}>
                        <LinhaPedido
                          pedido={p}
 cancelamento={cancelamentos.get(p.id)} edicao={edicoes.get(p.id)}
                          ativo={p.id === selecionadoId}
                          rotulo={`${nf ? `NF ${nf} · ` : ""}${medidasColeta(emb?.volumes ?? null, emb?.peso_kg ?? null)}`}
                          onSelecionar={() => setSelecionadoId(p.id)}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
              {prontosDespacho.length === 0 && nfEmitida.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma caixa pronta para despacho.
                </p>
              ) : (
                <div className="space-y-3">
                  {gruposColeta.map((grupo) => (
                    <div key={grupo.modalCodigo} className="space-y-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        {grupo.modalNome} · {grupo.caixas.length}
                      </p>
                      <ul className="space-y-2">
                        {grupo.caixas.map((caixa) => (
                          <li key={caixa.pedido_id}>
                            <button
                              type="button"
                              onClick={() => setSelecionadoId(caixa.pedido_id)}
                              className={cn(
                                "w-full rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent",
                                caixa.pedido_id === selecionadoId && "border-primary bg-accent",
                              )}
                            >
                              <span className="block truncate text-sm">
                                {caixa.id_externo} · {caixa.cliente}
                                {caixa.cep ? ` · CEP ${caixa.cep.slice(0, 5)}-${caixa.cep.slice(5)}` : ""}
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {medidasColeta(caixa.volumes, caixa.peso_kg)} · {esperaColeta(caixa.embaladoEm)}
                              </span>
                              {!!caixa.juntos?.length && (
                                <span className="block truncate text-xs text-muted-foreground">{rotuloMesmaCaixa(caixa.juntos)}</span>
                              )}
                              {(() => { const p = pedidos.find((p) => p.id === caixa.pedido_id); return p ? <SeloInstrucaoExpedicao pedido={p} /> : null; })()}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* ── Coluna 2: a estação do pedido selecionado ───────────────────── */}
        <div className="min-w-0 space-y-4">
          {!selecionado ? (
            <EstadoVazio
              icone={Inbox}
              titulo="Bancada vazia"
              mensagem="Nenhum pedido aguardando — pedidos da matriz SP aparecem aqui assim que a bifurcação B2C ligar."
            />
          ) : (
            <>
              {selecionadoInterno && <TimelineTransferencia pedidoId={selecionado.id} />}
              {!selecionadoInterno && <FaixaInstrucaoExpedicao pedido={selecionado} />}
              <FaixaTrocaCdPausa nivel={selecionado.atencao_nivel} motivo={selecionado.atencao_motivo} />
              {!selecionadoInterno && <PainelIrmaosMesa pedidoId={selecionado.id} etapa={estacaoSelecionada} bloqueado={bloqueado} />}
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
                    <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium">
                       {selecionadoInterno ? `${selecionado.id_externo} · ${selecionado.cd_rotulo ?? "—"} → ${selecionado.destino_interno ?? "—"}` : selecionado.cliente_nome ?? "cliente sem nome"}
                    </p>
                     {selecionadoInterno ? <Selo estado="info">Transferência</Selo> : <IdentidadesPedido
                       sncf={selecionado.id_externo}
                       bling={identidadesSelecionado?.bling_pedido_numero}
                       nf={identidadesSelecionado?.nf_refs}
                       loja={identidadesSelecionado?.order_name}
                     />}
                     {selecionadoEhB2B && (
                       <div className="flex flex-wrap items-center gap-2">
                         <Selo estado="info">B2B</Selo>
                         <span className="text-xs text-muted-foreground">
                           {selecionado.cliente_nome ?? "razão social não informada"}
                         </span>
                       </div>
                     )}
                     {avisoNfQ.data && <p className="flex items-start gap-2 whitespace-normal text-sm text-warning"><AlertTriangle className="size-4 shrink-0" aria-hidden="true" />NF com transportadora {avisoNfQ.data} — avaliar CC-e</p>}
                     {avisoNfQ.error && <p className="text-xs text-destructive">{formatError(avisoNfQ.error)}</p>}
                     {(() => {
                       return !selecionadoInterno && selecionadoCorreios ? (
                         <SeloServicoCorreios
                           servico={selecionado.servico_correios}
                           freteValor={selecionado.frete_cliente_valor}
                           freteGratis={selecionado.frete_gratis}
                         />
                       ) : null;
                     })()}
                     {selecionadoEhVD && (
                       <div className="flex flex-wrap items-center gap-2">
                         <Selo estado="info">Site SP · venda direta</Selo>
                         <span className="text-xs text-muted-foreground">
                           Entrega: {rotuloEntregaVendaDireta(modoEntregaSelecionado, modaisQ.data ?? [], vdModosQ.data ?? [])}
                         </span>
                       </div>
                     )}
                    <p className="text-xs text-muted-foreground">
                      {!selecionadoInterno && `${formatBRL(selecionado.valor_liquido)} · `}recebido {fmtDataHora(selecionado.recebido_em)}
                    </p>
                    {cancelamentoSelecionado && (
                      <div className="space-y-0.5">
                        <Selo estado="destructive">Cancelamento solicitado · {cancelamentoSelecionado.numero}</Selo>
                        {cancelamentoSelecionado.motivo && (
                          <p className="text-xs text-muted-foreground">Motivo: {cancelamentoSelecionado.motivo}</p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <MoverPedidoMesa key={selecionado.id} pedidoId={selecionado.id} bloqueado={cancelamentoSelecionado != null} />
                    {podeDevolver && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { setMotivoDevolver(""); setPerguntaDevolver(null); setConfirmadoDevolver(false); setDevolverAberto(true); }}
                        disabled={devolver.isPending}
                      >
                        <Undo2 aria-hidden="true" />
                        Devolver p/ fila
                      </Button>
                    )}
                    <SeloPostagem pedido={selecionado} />
                    <Selo estado={selecionado.estourou_limite ? "warning" : "info"}>
                      {selecionado.etapa_rotulo ?? selecionado.etapa} · {tempoParado(selecionado.minutos_parado)}
                    </Selo>
                  </div>
                </CardContent>
              </Card>

              {edicaoSelecionada && <AlertaEdicaoLoja edicao={edicaoSelecionada} />}

              {cancelamentoSelecionado && (
                <div className="flex items-start justify-between gap-2 rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive-strong">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Cliente pediu cancelamento ({cancelamentoSelecionado.numero}). Não siga com este pedido — devolva os itens à prateleira.
                    </span>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setEncerrarAberto(true)}
                    className="shrink-0"
                  >
                    Itens na prateleira · encerrar pedido
                  </Button>
                </div>
              )}

              {cancelamentoSelecionado && (
                <AlertDialog open={encerrarAberto} onOpenChange={setEncerrarAberto}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Encerrar {selecionado.id_externo}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Confirme que os itens já voltaram à prateleira. O pedido sai da mesa como cancelado.
                        O reembolso e a NF seguem no funil de devolução ({cancelamentoSelecionado.numero}).
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={encerrar.isPending}>Voltar</AlertDialogCancel>
                      <AlertDialogAction
                        disabled={encerrar.isPending}
                        onClick={(e) => {
                          e.preventDefault();
                          const pedidoId = selecionado.id;
                          encerrar.mutate(
                            { p_pedido_id: pedidoId },
                            {
                              onSuccess: () => {
                                setSelecionadoId(null);
                                setEncerrarAberto(false);
                              },
                            },
                          );
                        }}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      >
                        {encerrar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                        Confirmar e encerrar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}

              <Dialog open={devolverAberto} onOpenChange={(open) => { if (!devolver.isPending) setDevolverAberto(open); }}>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Devolver {selecionado.id_externo} para a fila</DialogTitle>
                    <DialogDescription>
                      O pedido volta para pré-separação. Informe o motivo — ele fica na trilha do pedido.
                    </DialogDescription>
                  </DialogHeader>
                  <Textarea
                    value={motivoDevolver}
                    onChange={(e) => setMotivoDevolver(e.target.value)}
                    placeholder="Motivo da devolução"
                    rows={3}
                  />
                  {perguntaDevolver && <ConfirmacaoMovimentoMesa texto={perguntaDevolver} confirmado={confirmadoDevolver} onChange={setConfirmadoDevolver} disabled={devolver.isPending} />}
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setDevolverAberto(false)} disabled={devolver.isPending}>
                      Voltar
                    </Button>
                    <Button
                      disabled={!podeConfirmarMovimento(true, motivoDevolver, perguntaDevolver, confirmadoDevolver) || devolver.isPending}
                      onClick={async () => {
                        const pedidoId = selecionado.id;
                        try {
                          const r = await devolver.mutateAsync({ p_pedido_id: pedidoId, p_para: "fila", p_motivo: motivoDevolver.trim(), p_respostas: respostasMovimento(confirmadoDevolver) });
                          if (r.ok === false) { setPerguntaDevolver(r.texto); setConfirmadoDevolver(false); return; }
                          setDevolverAberto(false);
                        } catch { /* mensagem real exibida pela mutation */ }
                      }}
                    >
                      {devolver.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                      Devolver p/ fila
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {!selecionadoInterno && estacaoSelecionada === "nf_emitida" && !selecionadoCorreios && (() => {
                const emb = embalagemDoPedido(eventosSelecionado);
                const nf = identidadesSelecionado?.nf_refs;
                return (
                  <DespachoB2b
                    pedidoId={selecionado.id}
                    modalCodigo={modalSelecionado}
                    modais={modaisQ.data ?? []}
                    medidas={`Embalado ${emb?.volumes ?? "?"} vol · ${emb?.peso_kg ?? "?"} kg`}
                    nfRotulo={nf ? `NF ${nf}` : null}
                    clienteNome={selecionado.cliente_nome}
                    despachando={despachar.isPending}
                    bloqueado={bloqueado || selecionado.postagem_bloqueada === true}
                    avisoPostagem={avisoPostagem(selecionado)}
                    onDespachar={(modal, referencia, executor) =>
                      despachar.mutate({
                        p_pedido_id: selecionado.id,
                        p_modal: modal,
                        p_referencia: referencia,
                        p_executor: executor,
                      })
                    }
                  />
                );
              })()}

              {selecionadoInterno && selecionado.ti_exige_nf && estacaoSelecionada === "aguardando_nf" && (() => {
                const emb = embalagemDoPedido(eventosSelecionado);
                return <NfRemessaTi key={selecionado.id} pedidoId={selecionado.id} volumes={emb?.volumes ?? null} pesoKg={emb?.peso_kg ?? null} bloqueado={bloqueado} />;
              })()}
              {!selecionadoInterno && estacaoSelecionada === "aguardando_nf" && (
                <Card>
                  <CardContent className="space-y-2 p-4">
                    {(() => {
                      const emb = embalagemDoPedido(eventosSelecionado);
                      const medidas = `Embalado ${emb?.volumes ?? "?"} vol · ${emb?.peso_kg ?? "?"} kg`;
                      return estacaoSelecionada === "aguardando_nf" ? (
                        <div className="space-y-2">
                          <p className="text-sm">{medidas} — aguardando a NF do Fiscal (matriz SP).</p>
                          <SolicitacaoNf linha={aguardandoNfPorPedido.get(selecionado.id)} bloqueado={bloqueado} />
                        </div>
                      ) : (
                        <p className="text-sm">{medidas} — NF emitida, despacho em breve.</p>
                      );
                    })()}
                  </CardContent>
                </Card>
              )}

              {selecionadoInterno && estacaoSelecionada === "entrega" && <Card><CardContent className="space-y-3 p-4">
                <Button onClick={() => { setRecebidoPor(""); setEntregaAberta(true); }}>Entregue no {selecionado.destino_interno ?? "destino"}</Button>
                <Dialog open={entregaAberta} onOpenChange={(v) => { if (!entregarTi.isPending) setEntregaAberta(v); }}><DialogContent>
                  <DialogHeader><DialogTitle>Entregue no {selecionado.destino_interno ?? "destino"}</DialogTitle><DialogDescription>{selecionado.id_externo} · {selecionado.cd_rotulo} → {selecionado.destino_interno}</DialogDescription></DialogHeader>
                  <Label htmlFor="ti-recebido-por">Recebido por (opcional)</Label><Input id="ti-recebido-por" value={recebidoPor} onChange={(e) => setRecebidoPor(e.target.value)} />
                  {entregarTi.error && <p className="text-sm text-destructive">{formatError(entregarTi.error)}</p>}
                  <DialogFooter><Button variant="outline" disabled={entregarTi.isPending} onClick={() => setEntregaAberta(false)}>Voltar</Button><Button disabled={entregarTi.isPending} onClick={async () => {
                    try { await entregarTi.mutateAsync({ p_pedido_id: selecionado.id, p_recebido_por: recebidoPor.trim() || null }); setEntregaAberta(false); setSelecionadoId(null); } catch { /* erro exibido pela mutation */ }
                  }}>{entregarTi.isPending && <Loader2 className="animate-spin" />}Confirmar entrega</Button></DialogFooter>
                </DialogContent></Dialog>
              </CardContent></Card>}
              {estacaoSelecionada === "fila" && (
                <Card>
                  <CardContent className="space-y-3 p-4">
                    <p className="text-sm text-muted-foreground">
                      Pedido roteado para a Mesa SP, ainda em pré-separação. Puxar
                      leva o estágio para “em separação” e abre a picking list.
                    </p>
                    <Button
                      onClick={() => puxar.mutate({ p_pedido_id: selecionado.id })}
                      disabled={puxar.isPending || bloqueado}
                    >
                      {puxar.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                      Puxar este pedido
                    </Button>
                  </CardContent>
                </Card>
              )}

              <AguardandoItemMesa key={selecionado.id} pedido={selecionado} itens={itensQ.data ?? []} eventos={eventosSelecionado} bloqueado={bloqueado} carregando={itensQ.isLoading} erroItens={itensQ.error} />

              {estacaoSelecionada === "separacao" && (
                <EstacaoSeparacao
                  itens={itensQ.data ?? []}
                  carregando={itensQ.isLoading}
                  pedido={selecionado}
                   identidades={identidadesSelecionado}
                  onConcluir={() => iniciarConferencia.mutate({ p_pedido_id: selecionado.id })}
                  imagens={imagensQ.data ?? new Map()}
                  bloqueado={bloqueado}
                />
              )}

              {estacaoSelecionada === "conferencia" && (
                <EstacaoConferencia
                  pedidoId={selecionado.id}
                  itens={itensQ.data ?? []}
                  imagens={imagensQ.data ?? new Map()}
                  carregando={itensQ.isLoading}
                  registrando={conferir.isPending || voltarSeparacao.isPending}
                  onRegistrar={registrarConferencia}
                  onVoltarSeparacao={(motivo, confirmado) => voltarSeparacao.mutateAsync({ p_pedido_id: selecionado.id, p_para: "separacao", p_motivo: motivo, p_respostas: respostasMovimento(confirmado) })}
                  bloqueado={bloqueado}
                />
              )}

              {(!selecionadoInterno || selecionado.ti_exige_nf) && estacaoSelecionada === "embalagem" && (
                <EstacaoEmbalagem
                  transferenciaInterna={selecionadoInterno}
                  pedidoId={selecionado.id}
                  enderecoEntrega={selecionado.endereco_entrega}
                  modoVendaDireta={modoEntregaSelecionado}
                  modalVendaDireta={modalVdSelecionado}
                  servicoCorreios={selecionadoInterno ? undefined : { servico: selecionado.servico_correios, freteValor: selecionado.frete_cliente_valor, freteGratis: selecionado.frete_gratis }}
                  itens={itensQ.data ?? []}
                  modais={modaisQ.data ?? []}
                  regras={regrasQ.data ?? []}
                  checklist={checklistQ.data ?? []}
                  marcados={marcacoesQ.data ?? []}
                  marcandoItemId={marcarRotina.isPending ? marcarRotina.variables?.p_item_id ?? null : null}
                  onAlternarMarcacao={(itemId, marcado) =>
                    marcarRotina.mutate({
                      p_pedido_id: selecionado.id,
                      p_item_id: itemId,
                      p_marcado: marcado,
                    })
                  }
                  caixas={caixasQ.data ?? []}
                  carregandoCaixas={caixasQ.isLoading}
                  erroCaixas={caixasQ.error ? formatError(caixasQ.error) : null}
                  salvando={embalar.isPending || trocarModal.isPending}
                  instrucaoPendente={bloqueiaAvancoInstrucao(selecionado)}
                  bloqueado={bloqueado}
                  irmaosProntos={selecionadoInterno || selecionadoEhB2B ? [] : irmaosProntosParaJunto(grupoSelecionado)}
                  irmaosAtras={selecionadoInterno || selecionadoEhB2B ? [] : irmaosAtras(grupoSelecionado)}
                  rotulosEtapa={irmaosMesa.rotulos}
                  onEmbalar={(pesoKg, volumes, modal, checklist, caixaCodigo, motivoTroca, caixaDim, juntoCom) => {
                    const args = {
                      p_pedido_id: selecionado.id,
                      p_peso_kg: pesoKg,
                      p_volumes: volumes,
                      p_modal: modal,
                      p_checklist: checklist,
                      p_caixa_codigo: caixaCodigo,
                      p_caixa_dim: caixaDim,
                      ...(juntoCom && juntoCom.length > 0 ? { p_junto_com: juntoCom } : {}),
                    };
                    if (motivoTroca) {
                      trocarModal.mutate(
                        { p_pedido_id: selecionado.id, p_modal: modal, p_motivo: motivoTroca },
                        { onSuccess: () => embalar.mutate(args) },
                      );
                    } else {
                      embalar.mutate(args);
                    }
                  }}
                />
              )}

              {!selecionadoInterno && selecionadoVaiJunto && (estacaoSelecionada === "documentos" || estacaoSelecionada === "despacho") ? null
               : !selecionadoInterno && estacaoSelecionada === "documentos" && (() => {
                const emb = embalagemDoPedido(eventosSelecionado);
                return (
                  <EstacaoDocumentos
                    pedido={selecionado}
                    itens={itensQ.data ?? []}
                    embalagem={emb}
                    modalNome={emb?.modal ? modalPorCodigo.get(emb.modal)?.nome ?? emb.modal : null}
                    bloqueado={bloqueado}
                  />
                );
              })()}

              {!selecionadoInterno && !selecionadoVaiJunto && (estacaoSelecionada === "despacho" || (selecionadoEhB2B && estacaoSelecionada === "nf_emitida" && selecionadoCorreios)) && (
                <EstacaoDespacho
                  nfRotulo={estacaoSelecionada === "nf_emitida" && identidadesSelecionado?.nf_refs ? `NF ${identidadesSelecionado.nf_refs}` : null}
                  pedidoId={selecionado.id}
                  modais={modaisQ.data ?? []}
                  modalEmbalado={modalSelecionado}
                  despachando={despachar.isPending}
                  onDespachar={(modal, referencia, executor, opcoes) =>
                    despachar.mutate({
                      p_pedido_id: selecionado.id,
                      p_modal: modal,
                      p_referencia: referencia,
                      p_executor: executor,
                    }, opcoes)
                  }
                  ehVendaDireta={origemQ.data === "venda_direta"}
                  origemCarregando={origemQ.isLoading}
                  avisoPostagem={avisoPostagem(selecionado)}
                  gruposColeta={selecionadoAguardandoRetirada ? [] : gruposColeta}
                  despachandoLote={despacharLote.isPending}
                  bloqueado={bloqueado || selecionado.postagem_bloqueada === true}
                  idExterno={selecionado.id_externo}
                  clienteNome={selecionado.cliente_nome}
                  onRetiradaRegistrada={() => setSelecionadoId(null)}
                  erroDespacho={despachar.isError && despachar.variables?.p_pedido_id === selecionado.id ? formatError(despachar.error) : null}
                  onDespacharLote={(modalCodigo, itens, aoTerminar) =>
                    {
                      const lista = itens.filter((i) => !cancelamentos.has(i.pedido_id) && !edicoes.has(i.pedido_id) && !pedidos.find(p => p.id === i.pedido_id)?.postagem_bloqueada);
                      if (lista.length > 0) despacharLote.mutate({ p_modal: modalCodigo, p_itens: lista }, { onSuccess: aoTerminar });
                    }
                  }
                />
              )}
            </>
          )}
        </div>

        {/* ── Coluna 3: trilha do pedido ──────────────────────────────────── */}
        <div className="min-w-0">
          {selecionado && <TrilhaPedido eventos={eventosSelecionado} />}
        </div>
      </div>
    </PageShell>
    </IrmaosMesaContext.Provider>
    </BonificacaoProvider>
  );
}

function IdentidadesPedido({
  sncf, bling, nf, loja,
}: {
  sncf: string;
  bling?: string | null;
  nf?: string | null;
  loja?: string | null;
}) {
  const partes = [
    { rotulo: "SNCF", valor: sncf },
    { rotulo: "Bling", valor: bling },
    { rotulo: "NF", valor: nf },
    { rotulo: "Loja", valor: loja },
  ].filter((item): item is { rotulo: string; valor: string } => Boolean(item.valor));

  return (
    <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
      {partes.map((item, indice) => (
        <span key={item.rotulo}>
          {indice > 0 && <span aria-hidden="true">· </span>}
          {item.rotulo} <span className="font-mono">{item.valor}</span>
        </span>
      ))}
    </p>
  );
}

function esperaColeta(iso: string): string {
  const minutos = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas}h`;
  return `há ${Math.floor(horas / 24)}d`;
}

function medidasColeta(volumes: number | null, pesoKg: number | null): string {
  const partes = [volumes != null ? `${volumes} vol.` : "volumes não registrados"];
  if (pesoKg != null) partes.push(`${pesoKg} kg`);
  return partes.join(" · ");
}

function AlertaEdicaoLoja({ edicao }: { edicao: EdicaoLojaMesa }) {
  const pedirNf = usePedirNfNovaMesa();
  return (
    <div className="space-y-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-strong" role="alert">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">Pedido editado na loja depois da NF {edicao.nf_numero ?? "?"}</p>
          {edicao.correcao_numero ? (
            <>
              <p className="font-medium">NF nova pedida · {edicao.correcao_numero}</p>
              {edicao.correcao_passo && <p>{edicao.correcao_passo}</p>}
            </>
          ) : (
            <>
              <p>Não separe nem despache: a nota não bate com o pedido atual. Peça a NF nova — o Fiscal anula a antiga e transmite a nova; a trava cai sozinha quando ela chegar.</p>
              <Button size="sm" disabled={pedirNf.isPending} onClick={() => pedirNf.mutate(edicao.pedido_id)}>
                {pedirNf.isPending && <Loader2 className="mr-1 size-4 animate-spin" aria-hidden="true" />}
                Pedir NF nova ao Fiscal
              </Button>
            </>
          )}
        </div>
      </div>
      <table className="w-full text-left text-xs">
        <thead><tr className="border-b border-warning/30"><th className="py-1 pr-2 font-medium">Item</th><th className="px-2 py-1 font-medium">Na nota (mesa)</th><th className="py-1 pl-2 font-medium">Na loja agora</th></tr></thead>
        <tbody>
          {edicao.itens.map((item) => (
            <tr key={item.sku} className="border-b border-warning/20 last:border-0">
              <td className="py-1.5 pr-2"><span className="block">{item.descricao ?? "Item sem descrição"}</span><span className="block text-muted-foreground"><CodProduto chave={item.sku} variant="compacto" /></span></td>
              <td className="px-2 py-1.5">{rotuloQuantidadeEdicaoLoja(item.qtd_pedido, "nota")}</td>
              <td className="py-1.5 pl-2">{rotuloQuantidadeEdicaoLoja(item.qtd_loja, "loja")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LinhaPedido({
  pedido, ativo, rotulo, onSelecionar, cancelamento, edicao,
}: {
  pedido: PedidoMesa;
  cancelamento?: CancelamentoMesa;
  edicao?: EdicaoLojaMesa;
  ativo: boolean;
  /** Opcional: quando a linha já vive num grupo de estação, o rótulo é o grupo. */
  rotulo?: string;
  onSelecionar: () => void;
}) {
  const modaisQ = useModaisEntrega();
  const vdModosQ = useVdModosModal();
  return (
    <button
      type="button"
      onClick={onSelecionar}
      className={cn(
        "w-full rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent",
        ativo && "border-primary bg-accent",
      )}
    >
      <span className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="truncate">{pedido.id_externo}</span>
        {!ehTransferenciaMesa(pedido.canal) && <SeloInstrucaoExpedicao pedido={pedido} />}
        {ehTransferenciaMesa(pedido.canal) && <Selo estado="info">Transferência</Selo>}
        {pedidoEhVendaDireta(pedido.id_externo) && <Selo estado="info">Site SP · venda direta</Selo>}
        {pedidoEhB2B(pedido.canal) && <Selo estado="info">B2B</Selo>}
        {!ehTransferenciaMesa(pedido.canal) && <SeloIrmaoMesa pedidoId={pedido.id} />}
        <SeloPostagem pedido={pedido} />
        <SeloDespachoVD d={pedido} expectativa={pedido.data_expectativa_cliente} variante="selo" />
        <TagBonificadoPedido pedidoId={pedido.id} />
        <SelosPrioridadeMesa pedido={pedido} />
        {cancelamento && <Selo estado="destructive">Cancelamento solicitado · {cancelamento.numero}</Selo>}
        {edicao && <Selo estado="warning">{edicao.correcao_numero ? "Editado na loja · NF nova pedida" : "Editado na loja · refazer NF"}</Selo>}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {ehTransferenciaMesa(pedido.canal) ? `${pedido.cd_rotulo ?? "—"} → ${pedido.destino_interno ?? "—"}` : pedido.cliente_nome ?? "cliente sem nome"}
        {rotulo ? ` · ${rotulo}` : ""}
      </span>
      <span className={cn("block truncate text-xs", pedido.estourou_limite ? "text-warning-strong" : "text-muted-foreground")}>
        {pedido.etapa_rotulo ?? pedido.etapa} · {tempoParado(pedido.minutos_parado)}
      </span>
      <SeloItensFaltantes pedido={pedido} />
      {pedidoEhVendaDireta(pedido.id_externo) && (
        <span className="block truncate text-xs text-muted-foreground">
          Entrega: {rotuloEntregaVendaDireta(modoEntregaVendaDireta(pedido.endereco_entrega), modaisQ.data ?? [], vdModosQ.data ?? [])}
        </span>
      )}
    </button>
  );
}

function QuadroBancada({
  colunas, pedidos, cancelamentos, edicoes, selecionadoId, onSelecionar, aChegar, agendadosFila, aChegarCarregando, aChegarErro, onAbrirAChegar,
}: {
  aChegar: PedidoAChegar[];
  agendadosFila: PedidoMesa[];
  aChegarCarregando: boolean;
  aChegarErro: unknown;
  onAbrirAChegar: (id: string) => void;
  colunas: ColunaQuadro[];
  pedidos: PedidoMesa[];
  cancelamentos: Map<string, CancelamentoMesa>;
  edicoes: Map<string, EdicaoLojaMesa>;
  selecionadoId: string | null;
  onSelecionar: (id: string) => void;
}) {
  const cartao = (p: PedidoMesa, agendado = false) => (
                  <button
                    type="button"
                    onClick={() => onSelecionar(p.id)}
                    className={cn(
                      "w-full rounded border px-1 py-0.5 text-left text-[11px] leading-tight transition-colors hover:bg-accent",
                      p.estourou_limite && "border-warning/60 bg-warning/10",
                      agendado && "border-l-4 border-l-info bg-card",
                      p.id === selecionadoId && "border-primary bg-accent",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-0.5">
                      <span className="font-medium">{p.id_externo}</span>
                      {!ehTransferenciaMesa(p.canal) && <SeloInstrucaoExpedicao pedido={p} />}
                      {ehTransferenciaMesa(p.canal) && <Selo estado="info">Transferência</Selo>}
                      {pedidoEhVendaDireta(p.id_externo) && <Selo estado="info">VD</Selo>}
                      {pedidoEhB2B(p.canal) && <Selo estado="info">B2B</Selo>}
                      <SeloPostagem pedido={p} />
                      <SeloDespachoVD d={p} expectativa={p.data_expectativa_cliente} variante="selo" />
                      <TagBonificadoPedido pedidoId={p.id} />
                      <SelosPrioridadeMesa pedido={p} />
                      {p.cd_codigo && p.cd_codigo !== CENTRO_SITE_SP && p.cd_rotulo && <Selo estado="info">{p.cd_rotulo}</Selo>}
                      {cancelamentos.has(p.id) && <Selo estado="destructive">Cancel.</Selo>}
                      {edicoes.has(p.id) && <Selo estado="warning">{edicoes.get(p.id)?.correcao_numero ? "Editado na loja · NF nova pedida" : "Editado na loja · refazer NF"}</Selo>}
                    </span>
                    <SeloItensFaltantes pedido={p} />
                    <span className="block truncate text-muted-foreground">{ehTransferenciaMesa(p.canal) ? `${p.cd_rotulo ?? "—"} → ${p.destino_interno ?? "—"}` : p.cliente_nome ?? "cliente sem nome"}</span>
                    <span className={cn("block", p.estourou_limite ? "text-warning-strong" : "text-muted-foreground")}>
                      {ehTransferenciaMesa(p.canal) ? `${p.etapa_rotulo ?? p.etapa} · ` : ""}{tempoParado(p.minutos_parado)}
                    </span>
                    <FaixaTrocaCdPausa nivel={p.atencao_nivel} motivo={p.atencao_motivo} className="mt-1" />
                  </button>
  );
  if (colunas.length === 0) return null;
  const idsAgendados = new Set(agendadosFila.map((p) => p.id));
  const carregandoOuErro = aChegarCarregando || !!aChegarErro;
  const rotuloContador = carregandoOuErro ? null : rotuloContadorAChegar(agendadosFila.length, aChegar.length);
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      <div className={cn(
        "flex min-w-[150px] flex-1 flex-col rounded-md border p-1.5",
        aChegar.length + agendadosFila.length === 0 ? "bg-muted/40 text-muted-foreground" : "bg-card",
      )} aria-label={rotuloContador ? `A chegar e agendados: ${rotuloContador}` : "A chegar e agendados"}>
        <p className="mb-1 flex shrink-0 items-center justify-between text-xs font-medium">
          <span>A chegar e agendados</span>
          <span title={rotuloContador ?? "—"}>
            {carregandoOuErro ? "—" : agendadosFila.length > 0 ? (
              <>
                <span className="text-info">{agendadosFila.length}</span>
                <span className="text-muted-foreground"> · </span>
                <span>{aChegar.length}</span>
              </>
            ) : aChegar.length}
          </span>
        </p>
        <ul className="h-[180px] space-y-0.5 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
          {aChegarCarregando ? <li><Skeleton className="h-16 w-full" /></li> : aChegarErro ? <li className="text-xs text-destructive">{formatError(aChegarErro)}</li> : aChegar.length + agendadosFila.length === 0 ? <li className="text-xs text-muted-foreground">Nada a chegar nem agendado</li> : <>
          {agendadosFila.length > 0 && (
            <>
              <li><p className="pb-0.5 text-xs font-medium text-info">Agendados</p></li>
              {agendadosFila.map((p) => <li key={p.id}>{cartao(p, true)}</li>)}
              {aChegar.length > 0 && <li><p className="border-t pt-2 text-xs font-medium text-muted-foreground">A chegar</p></li>}
            </>
          )}
          {aChegar.map((p) => (
            <li key={p.pedido_id} data-foco-id={p.pedido_id}>
              <Tooltip>
              <TooltipTrigger asChild>
              <button type="button" disabled={!p.pedido_id} onClick={() => { if (p.pedido_id) onAbrirAChegar(p.pedido_id); }}
                className="w-full rounded border bg-card px-1 py-0.5 text-left text-[11px] leading-tight whitespace-normal transition-colors hover:bg-accent disabled:opacity-50">
                <span className="flex flex-wrap items-center gap-0.5">
                  <span className="font-medium">{p.id_externo}</span>
                  <Selo estado="info">{ehTransferenciaMesa(p.canal) ? "Transferência" : pedidoEhVendaDireta(p.id_externo ?? "") ? "VD" : p.canal?.toUpperCase()}</Selo>
                  <TagBonificadoPedido pedidoId={p.pedido_id} />
                  {p.com_erro && <Selo estado="warning">erro</Selo>}
                  <SeloDespachoVD d={p} expectativa={p.data_expectativa_cliente} variante="selo" />
                </span>
                <span className="block truncate text-muted-foreground">{p.cliente_nome ?? "cliente sem nome"}</span>
                <span className="block text-muted-foreground">{p.estagio_rotulo}</span>
                {p.motivo_liberado && <span className="block text-muted-foreground">{p.motivo_liberado}</span>}
                {p.recebido_em && <span className="block text-muted-foreground">{esperaColeta(p.recebido_em)}</span>}
              </button>
              </TooltipTrigger>
              {p.proxima_acao && <TooltipContent className="max-w-[280px]">{p.proxima_acao}</TooltipContent>}
              </Tooltip>
            </li>
          ))}
          </>}
        </ul>
      </div>
      {colunas.map((c) => {
        const grupoBase = pedidos.filter((p) => c.etapas.includes(p.etapa) && !(c.etapas.includes("fila") && idsAgendados.has(p.id)));
        const ehDespacho = c.etapas.includes("despacho");
        const doGrupo = ehDespacho ? ordenarDespachoPorStatus(grupoBase) : c.etapas.includes("fila") ? ordenarFila(grupoBase) : grupoBase;
        return (
          <div
            key={c.codigo}
            className={cn(
              "flex min-w-[150px] flex-1 flex-col rounded-md border p-1.5",
              doGrupo.length === 0 ? "bg-muted/40 text-muted-foreground" : "bg-card",
            )}
          >
            <p className="mb-1 flex shrink-0 items-center justify-between text-xs font-medium">
              <span className="truncate">{c.rotulo}</span>
              <span>{doGrupo.length}</span>
            </p>
            <ul className="h-[180px] space-y-0.5 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
              {doGrupo.map((p, indice) => (
                <li key={p.id}>
                  {ehDespacho && p.postagem_bloqueada && !doGrupo[indice - 1]?.postagem_bloqueada && <p className="border-t pt-2 text-xs font-medium text-warning-strong">Aguardando etiqueta</p>}
                  {cartao(p)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** MESA-SP-PRIORIDADE: selo de corte (só hoje, antes do Despacho) e selo de fechamento do despacho. */
function SelosPrioridadeMesa({ pedido }: { pedido: PedidoMesa }) {
  const modaisQ = useModaisEntrega();
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const noDespacho = pedido.etapa === "despacho" || pedido.etapa === "nf_emitida";
  const nome = pedido.modal_previsto ? (modaisQ.data ?? []).find((m) => m.codigo.toUpperCase() === pedido.modal_previsto)?.nome ?? null : null;
  const corte = noDespacho ? null : seloCorte(pedido, agora, nome);
  const status = noDespacho ? seloStatusDespacho(pedido.despacho_status) : null;
  return (
    <>
      {corte && <Selo estado={corte.estado}>{corte.texto}</Selo>}
      {status && <span title={pedido.despacho_status_motivo ?? undefined}><Selo estado={status.estado}>{status.texto}</Selo></span>}
    </>
  );
}
