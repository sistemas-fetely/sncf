import { AvisoPostagem } from '@/components/logistica/SeloPostagem';
import { useEffect, useMemo, useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BotaoGuardado } from "@/components/acesso/BotaoGuardado";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { acaoModalDespacho, executarAcaoModalMesa } from "@/lib/logistica/trocaModalMesa";
import { requisitosDespachoModal } from "@/lib/logistica/despachoModal";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { formatError } from "@/lib/format-error";
import { normalizarCodigoCorreios, PADRAO_CODIGO_CORREIOS, type ModalEntrega } from "./tipos";
import { erroCodigoSro } from "@/lib/logistica/codigoSro";
import { useDocumentosMesa, useExecutoresMesa } from "./useMesaSp";
import { BotaoEtiquetaCorreios } from "./BotaoEtiquetaCorreios";
import { AvisoAgenciaSncf } from "./AvisoAgenciaSncf";
import { DadosEntregaDespacho } from "./DadosEntregaDespacho";

/**
 * Despacho individual (B2C e B2B). Modal pré-selecionado com o vigente;
 * trocar exige motivo e chama fn_mesa_sp_trocar_modal, voltando a Documentos. Os campos dependem do modal; quem valida de
 * verdade é `fn_mesa_sp_despachar` — o erro dela sobe como está (FAIL-LOUD).
 *
 * - Qualquer modal com executores ativos em `mesa_sp_executor`: "Quem entrega";
 *   referência obrigatória se o executor `exige_referencia`.
 * - Correios: despacho pelo rastreio; só "Já postei na agência" pede bipe.
 * - Retirada (B2B): "Quem retirou".
 * - Demais modais: despacho direto, sem referência inventada pela tela.
 */
interface Props {
  pedidoId: string;
  modalCodigo: string | null;
  modais: ModalEntrega[];
  despachando: boolean;
  bloqueado?: boolean;
  avisoPostagem?: string;
  /** Nome do cliente (razão social) — pré-preenche "Quem retirou". */
  clienteNome?: string | null;
  /** Presente quando o form vive num diálogo: mostra "Cancelar" no rodapé. */
  onCancelar?: () => void;
  onDespachar: (referencia: string | null, executor: string | null, modal: string) => void;
  onModalTrocado?: () => void;
  /** Erro do último despacho deste pedido: fica sob o campo até o operador tentar de novo. */
  erroDespacho?: string | null;
}

export function FormDespacho({ pedidoId, modalCodigo: modalEmbalagem, modais, despachando, bloqueado = false, avisoPostagem, clienteNome = null, onCancelar, onDespachar, onModalTrocado, erroDespacho = null }: Props) {
  const qc = useQueryClient();
  // Modal vigente: considera troca registrada depois da embalagem.
  const vigenteQ = useQuery({
    queryKey: ["mesa-sp", "modal-do-pedido", pedidoId],
    enabled: !!pedidoId,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.rpc as any)("fn_mesa_sp_modal_do_pedido", { p_pedido_id: pedidoId });
      if (error) throw new Error(error.message);
      return (data as string | null) ?? null;
    },
  });
  const modalVigente = modalEmbalagem ?? vigenteQ.data;
  const [escolhido, setEscolhido] = useState("");
  useEffect(() => { setEscolhido(""); }, [pedidoId, modalVigente]);
  const modalCodigo = escolhido || modalVigente;
  const houveTroca = !!modalVigente && !!escolhido && escolhido !== modalVigente;
  const [motivoTroca, setMotivoTroca] = useState("");
  const [salvandoTroca, setSalvandoTroca] = useState(false);
  const [erroTroca, setErroTroca] = useState<string | null>(null);
  const [jaPostei, setJaPostei] = useState(false);
  useEffect(() => { setJaPostei(false); }, [pedidoId, modalCodigo]);
  const opcoesModal = modais.filter((m) => m.ativo || m.codigo === modalVigente);

  async function despachar(refFinal: string | null, execFinal: string | null) {
    if (!modalCodigo || (avisoPostagem && acao !== "trocar")) return;
    setSalvandoTroca(true); setErroTroca(null);
    try {
      await executarAcaoModalMesa(acao, houveTroca, {
        trocar: async () => {
          const { data, error } = await supabase.rpc("fn_mesa_sp_trocar_modal", {
            p_pedido_id: pedidoId, p_modal: modalCodigo, p_motivo: motivoTroca.trim(),
          });
          if (error) throw new Error(error.message);
          const r = data as { ok?: boolean; erro?: string } | null;
          if (!r?.ok) throw new Error(r?.erro ?? "Troca de modal não confirmada pelo banco.");
          await qc.invalidateQueries({ queryKey: ["mesa-sp"] });
        },
        agencia: async () => {
          const { error } = await supabase.rpc("fn_mesa_sp_postar_agencia", { p_pedido_id: pedidoId });
          if (error) throw new Error(error.message);
          await qc.invalidateQueries({ queryKey: ["mesa-sp"] });
        },
        documentos: () => { toast.success("Modal trocado — refaça os documentos."); onModalTrocado?.(); },
        despachar: () => onDespachar(refFinal, execFinal, modalCodigo),
      });
    } catch (e) {
      const mensagem = formatError(e);
      setErroTroca(mensagem); toast.error(mensagem);
    } finally {
      setSalvandoTroca(false);
    }
  }

  const execQ = useExecutoresMesa();
  const modal = modais.find((m) => m.codigo === modalCodigo) ?? null;
  const executores = useMemo(
    () => (execQ.data ?? []).filter((e) => e.modal_codigo === modalCodigo),
    [execQ.data, modalCodigo],
  );
  const ehCorreios = modal?.exige_etiqueta_correios === true;
  const acao = acaoModalDespacho({ atual: modalVigente, escolhido: modalCodigo, correios: ehCorreios, jaPostei });
  const soTroca = acao === "trocar";
  const peloRastreio = acao === "rastreio";
  const docsQ = useDocumentosMesa(ehCorreios ? pedidoId : "");
  const [executor, setExecutor] = useState("");
  const [referencia, setReferencia] = useState("");

  const ehRetirada = modal?.sem_despacho === true && executores.length === 0 && !ehCorreios;
  useEffect(() => {
    setExecutor("");
    setReferencia(ehRetirada ? (clienteNome ?? "") : "");
  }, [pedidoId, modalCodigo, ehRetirada, clienteNome]);

  const codigoRegistrado = useMemo(() => {
    const linha = (docsQ.data ?? []).find((d) => d.tipo === "rastreio");
    const det = normalizarCodigoCorreios(linha?.detalhe ?? "");
    return PADRAO_CODIGO_CORREIOS.test(det) ? det : null;
  }, [docsQ.data]);

  if (!modalCodigo && vigenteQ.isLoading) {
    return <p className="text-sm text-muted-foreground">Carregando modal…</p>;
  }
  if (!modalCodigo) {
    return <p className="text-sm text-destructive">Embalagem sem modal registrado — não há como despachar.</p>;
  }

  let campo: { id: string; rotulo: string; placeholder: string; obrigatorio: boolean } | null = null;
  const requisitos = requisitosDespachoModal(modal, executores, executor);
  const execEscolhido = requisitos.executor;
  const usaExecutor = requisitos.usaExecutor;
  if (usaExecutor) {
    if (requisitos.exigeReferencia) {
      campo = { id: "ref-executor", rotulo: "Referência", placeholder: "ID ou referência da entrega", obrigatorio: true };
    }
  } else if (ehCorreios) {
    // Sempre pede o bipe, mesmo com código já no pedido (pode ser pré-postagem morta do Bling).
    campo = { id: "ref-correios", rotulo: "Código do comprovante", placeholder: "AA123456789BR", obrigatorio: true };
  } else if (modal?.sem_despacho) {
    campo = { id: "ref-retirada", rotulo: "Quem retirou", placeholder: "Nome de quem retira", obrigatorio: true };
  }

  const ref = campo?.id === "ref-correios" ? normalizarCodigoCorreios(referencia) : referencia.trim();
  const erroSro = campo?.id === "ref-correios" && ref !== "" ? erroCodigoSro(ref) : null;
  if (soTroca || peloRastreio) campo = null;
  const pode =
    (soTroca || !avisoPostagem) && (soTroca || requisitos.executorValido) &&
    (soTroca || !campo?.obrigatorio || ref !== "") &&
    (soTroca || erroSro === null) && !peloRastreio &&
    (!houveTroca || motivoTroca.trim() !== "") &&
    !salvandoTroca && !despachando && !bloqueado && !execQ.isLoading && !execQ.error && !vigenteQ.error && !(ehCorreios && (docsQ.isLoading || docsQ.error));

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="mesa-sp-modal">Modal</Label>
        <Select value={modalCodigo} onValueChange={(v) => { setEscolhido(v); setErroTroca(null); }} disabled={bloqueado}>
          <SelectTrigger id="mesa-sp-modal"><SelectValue placeholder="Escolher" /></SelectTrigger>
          <SelectContent>
            {opcoesModal.map((m) => <SelectItem key={m.codigo} value={m.codigo}>{m.nome}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {houveTroca && (
        <div className="space-y-1.5">
          <Label htmlFor="mesa-sp-troca-motivo">
            Motivo da troca <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <Textarea id="mesa-sp-troca-motivo" rows={2} value={motivoTroca} onChange={(e) => setMotivoTroca(e.target.value)} placeholder="Explique por que o modal mudou" />
        </div>
      )}

      {ehCorreios && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={jaPostei} onCheckedChange={(v) => setJaPostei(v === true)} disabled={salvandoTroca || despachando || bloqueado || !!avisoPostagem} />
          Já postei na agência
        </label>
      )}
      {erroTroca && <p role="alert" className="whitespace-pre-wrap text-sm text-destructive">{erroTroca}</p>}
      {peloRastreio && <p className="text-sm text-muted-foreground">Aguardando coleta — o despacho será registrado pelo rastreio dos Correios.</p>}

      {usaExecutor && !soTroca && !ehCorreios && <DadosEntregaDespacho pedidoId={pedidoId} bloqueado={bloqueado} />}

      {usaExecutor && !soTroca && (
        <div className="space-y-1.5">
          <Label htmlFor="mesa-sp-executor">Quem entrega <span className="text-destructive" aria-hidden="true">*</span></Label>
          <Select value={executor} onValueChange={setExecutor}>
            <SelectTrigger id="mesa-sp-executor">
              <SelectValue placeholder="Escolher" />
            </SelectTrigger>
            <SelectContent>
              {executores.map((e) => (
                <SelectItem key={e.codigo} value={e.codigo}>{e.nome}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {ehCorreios && !houveTroca && !jaPostei && <BotaoEtiquetaCorreios pedidoId={pedidoId} />}

      {ehCorreios && jaPostei && codigoRegistrado && (
        <p className="text-xs text-muted-foreground">
          Código já no pedido: <span className="font-mono">{codigoRegistrado}</span>. Bipe o comprovante — se for diferente, o bipado substitui.
        </p>
      )}

      {campo && (
        <div className="space-y-1.5">
          <Label htmlFor={`mesa-sp-${campo.id}`}>
            {campo.rotulo}
            {campo.obrigatorio && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}
          </Label>
          <Input
            id={`mesa-sp-${campo.id}`}
            className={campo.id === "ref-correios" ? "font-mono uppercase" : undefined}
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pode) {
                e.preventDefault();
                void despachar(ref || null, execEscolhido?.codigo ?? null);
              }
            }}
            placeholder={campo.placeholder}
            autoFocus={campo.id === "ref-correios"}
          />
          {execEscolhido?.codigo?.toUpperCase() === "LALAMOVE" && (
            <p className="text-xs text-muted-foreground">Opcional — o relatório da Lalamove completa no dia seguinte</p>
          )}
          {erroSro && <p className="text-xs text-destructive">{erroSro}</p>}
          {campo.id === "ref-correios" && <AvisoAgenciaSncf pedidoId={pedidoId} />}
          {erroDespacho && !despachando && <p className="whitespace-pre-wrap text-xs text-destructive">{erroDespacho}</p>}
        </div>
      )}

      {execQ.error && <p className="text-xs text-destructive">{formatError(execQ.error)}</p>}
      {vigenteQ.error && <p className="text-xs text-destructive">{formatError(vigenteQ.error)}</p>}
      {erroDespacho && !campo && !despachando && <p role="alert" className="whitespace-pre-wrap text-xs text-destructive">{erroDespacho}</p>}
      {docsQ.error && <p className="text-xs text-destructive">{formatError(docsQ.error)}</p>}

      <DialogFooter className="gap-2">
        {onCancelar && (
          <Button type="button" variant="outline" onClick={onCancelar}>
            Cancelar
          </Button>
        )}
        <AvisoPostagem mensagem={avisoPostagem}><BotaoGuardado
          slug="acao.expedicao_sp_operar"
          rotuloAcao={soTroca ? "Trocar modal e refazer documentos" : "Despachar pedido"}
          onClick={() => void despachar(ref || null, execEscolhido?.codigo ?? null)}
          disabled={!pode}
        >
          {despachando || salvandoTroca ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Truck aria-hidden="true" />}
          {soTroca ? "Trocar modal e refazer documentos" : peloRastreio ? "Aguardando coleta" : modal?.sem_despacho ? "Registrar retirada" : "Despachar"}
        </BotaoGuardado></AvisoPostagem>
      </DialogFooter>
    </div>
  );
}
