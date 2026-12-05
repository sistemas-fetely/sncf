import type { BlingClient } from "./bling-client.ts";
import { resolverParceiroBling } from "./parceiro-resolver.ts";
import { cachearNfSaida, semDocumentoFiscal } from "../nf-cache-storage.ts";
import {
  alertarDevolucaoSemReferencia,
  extrairFinNFeDoXml,
  extrairRefNFeDoXml,
  normalizarChaveNfe,
} from "../nf-referenciada.ts";

export function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

// Busca/criação do parceiro: fonte única em parceiro-resolver.ts (sem duplicar).
async function resolveParceiroId(supabase: any, contato: any): Promise<string | null> {
  return await resolverParceiroBling(supabase, contato, "bling");
}

// FONTE UNICA de resolucao: a regra vive no banco (fn_resolver_pedido_por_ref_bling).
// numeroPedidoLoja pode conter o codigo canonico da remessa gravado em pedido_remessa.codigo_bling.
// Remessas novas nascem no formato {id_externo}-R{NN} (ex.: PED-2121-R01); o formato /NN (ex.: PED-2121/01)
// so existe no legado ja emitido. A RPC resolve pela ponte pedido_remessa, com fallback exato e fallback
// sem sufixo, e ignora pedido cancelado.
async function resolvePedidoId(supabase: any, ref: any): Promise<string | null> {
  if (ref === null || ref === undefined || ref === "") return null;
  const r = String(ref).trim();
  if (!r) return null;
  const { data, error } = await supabase.rpc("fn_resolver_pedido_por_ref_bling", { p_ref: r });
  if (error) {
    console.error(`resolvePedidoId RPC falhou [ref=${r}]: ${error.message}`);
    return null;
  }
  return (data as string | null) ?? null;
}

export function parseBlingDate(val: unknown): string | null { if (!val) return null; const s = String(val).split(/[T ]/)[0]; return s.startsWith("0000") ? null : s; }

export const SITUACAO_MAP: Record<number, string> = { 1: "pendente", 2: "cancelada", 3: "pendente", 4: "rejeitada", 5: "autorizada", 6: "autorizada", 7: "registrada", 8: "pendente", 9: "denegada", 10: "pendente", 11: "bloqueada", };

// Deteccao de cancelamento: Bling devolve situacao=5 (autorizada) na listagem mesmo
// para nota cancelada. A verdade vem no detalhe, em situacaoCancelamento (numero,
// string ou objeto com .valor) e/ou cancelamento (objeto com dataCancelamento etc).
export function detectarCancelamento(d: any): { cancelada: boolean; raw: any } {
  const sc = d?.situacaoCancelamento;
  const scVal = sc != null && typeof sc === "object" ? sc.valor : sc;
  let porSituacaoCancelamento = false;
  if (scVal != null && scVal !== "" && scVal !== false) {
    const n = Number(scVal);
    if (Number.isFinite(n)) porSituacaoCancelamento = n > 0;
    else porSituacaoCancelamento = !/^(nao|não|n|0|false|sem)/i.test(String(scVal).trim());
  }
  const c = d?.cancelamento;
  const porCancelamento = c != null && c !== "" && c !== false &&
    (typeof c !== "object" || Object.keys(c).length > 0);
  return {
    cancelada: porSituacaoCancelamento || porCancelamento,
    raw: { situacaoCancelamento: sc ?? null, cancelamento: c ?? null },
  };
}

const REVALIDACAO_MAX = 40; // orcamento de 90s da funcao — teto de reconsultas por execucao


export type EstadoNfe = { criados: number; atualizados: number; erros: number; ultimoErro: string;
  revalidados: number; errosDetalhe: number; canceladasDetectadas: number; limite90d: string };
export function novoEstadoNfe(limite90d?: string): EstadoNfe {
  return { criados: 0, atualizados: 0, erros: 0, ultimoErro: "", revalidados: 0, errosDetalhe: 0, canceladasDetectadas: 0,
    limite90d: limite90d ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) };
}

// Porta unica: processa UMA NF (item da listagem ou detalhe) com a mesma regra da varredura.
// opts.forcarDetalhe: reabre o detalhe mesmo com a NF completa (reconferencia de
// status, inclusive 'pendente'). Sem opts o comportamento e o de sempre.
export async function processarNfItem(supabase: any, client: BlingClient, nf: any, st: EstadoNfe, opts?: { forcarDetalhe?: boolean }) {

  try {
    const blingId = String(nf.id);
    const parceiro_id = await resolveParceiroId(supabase, nf.contato);
    let pedido_venda_id: string | null = null;
    const sitNum = typeof nf.situacao === "object" ? nf.situacao?.valor : nf.situacao;

    // FALLBACK-EXIGE-SELECT: todo campo usado em `existing?.campo ?? null` abaixo
    // TEM que estar neste select. Se nao estiver, o coalesce apaga o dado na
    // proxima passada em que o detalhe nao for buscado. Caso que provou:
    // tipo_venda estava de fora e sobrou preenchido em apenas 7 de 435 NFs.
    const { data: existing } = await supabase
      .from("nfs_emitidas")
      .select("id, numero, situacao, data_emissao, valor_nota, pedido_venda_id, valor_frete, transportadora_nome, transportadora_cnpj, itens_json, numero_pedido_loja, bling_pedido_venda_numero, bling_pedido_venda_id, transporte_raw, serie, pdf_url, xml_url, tipo_venda, raw, duplicatas, duplicatas_sync_em")
      .eq("bling_id", blingId)
      .maybeSingle();


    const semValor = !existing || !existing.valor_nota || Number(existing.valor_nota) === 0;
    const semFrete = !existing?.valor_frete || Number(existing.valor_frete) === 0;
    const semPedido = !existing?.pedido_venda_id; const semTransporte = !existing?.transporte_raw;
    const semSerie = !existing?.serie;
    const semArquivo = !existing?.pdf_url || !existing?.xml_url;
    const semDuplicatas = !existing?.duplicatas_sync_em;

    // Nota completa e autorizada dos ultimos 90 dias pode ter sido cancelada DEPOIS
    // do sync — sem reconsulta o cancelamento fica invisivel para sempre.
    const revalidarCancelamento = !!existing && existing.situacao === "autorizada" &&
      !!existing.data_emissao && String(existing.data_emissao).slice(0, 10) >= st.limite90d &&
      st.revalidados < REVALIDACAO_MAX;

    // Busca detalhe apenas quando falta valor, frete, pedido, transporte, série,
    // arquivo (pdf_url/xml_url) ou duplicata — evita rate limit do Bling.
    // Pedido linkage tenta junto quando já estamos no detalhe, mas não aciona sozinho.
    let situacaoDetalhe: string | null = null;
    let numeroPedidoLojaRaw: string | null = null;
    let pedidoVendaNumeroRaw: string | null = null;
    let pedidoVendaBlingIdRaw: string | null = null;
    let serieDetalhe: string | null = null;

    if (opts?.forcarDetalhe || semValor || semFrete || semPedido || semTransporte || semSerie || semArquivo || semDuplicatas || revalidarCancelamento) {

      if (revalidarCancelamento) st.revalidados++;

      try {
        await sleep(120); // respeita rate limit do Bling (~3 req/s)
        const det = await client.get(`/nfe/${nf.id}`);
        const d = det?.data;
        if (d) {
          // Bling retorna situacao=5 (autorizada) mesmo após cancelamento.
          // O cancelamento real está em d.situacaoCancelamento ou d.cancelamento.
          const detSitNum = typeof d.situacao === "object" ? d.situacao?.valor : d.situacao;
          if (detSitNum != null) {
            situacaoDetalhe = SITUACAO_MAP[Number(detSitNum)] || null;
          }
          // Cancelamento tem PRECEDENCIA sobre o mapa de situacao.
          const canc = detectarCancelamento(d);
          if (canc.cancelada || SITUACAO_MAP[Number(detSitNum)] === "cancelada") {
            situacaoDetalhe = "cancelada";
            nf._cancelamentoRaw = canc.raw;
          }

          numeroPedidoLojaRaw = d.numeroPedidoLoja != null ? String(d.numeroPedidoLoja) : null;
          pedidoVendaNumeroRaw = d.pedidoVenda?.numero != null ? String(d.pedidoVenda.numero) : null;
          pedidoVendaBlingIdRaw = d.pedidoVenda?.id != null ? String(d.pedidoVenda.id) : null;
          serieDetalhe = d.serie != null ? String(d.serie) : null;



          // Valor
          if (semValor) {
            nf._valorResolvido = Number(
              d.valorNota ?? d.totalProdutos ?? d.total?.produtos ??
              d.total?.nota ?? d.totalNota ?? d.valor ?? 0
            ) || 0;
          }

          // Frete e transportadora
          nf._valorFrete = d.valorFrete != null ? Number(d.valorFrete) : null;
          
          nf._transportadoraNome = d.transporte?.transportador?.nome ?? d.transporte?.transportadora?.nome ?? d.transporte?.nome ?? null;
          nf._transportadoraCnpj = d.transporte?.transportador?.numeroDocumento ?? null; nf._transporteRaw = d.transporte ?? null;

          // tipo_venda: J = B2B, F = B2C
          const tipoPessoa = d.contato?.tipoPessoa ?? nf.contato?.tipoPessoa ?? null;
          nf._tipoVenda = tipoPessoa === "J" ? "B2B" : tipoPessoa === "F" ? "B2C" : null;

          nf._itens = Array.isArray(d.itens) && d.itens.length > 0 ? d.itens.map((it: any) => ({ codigo: it.codigo ?? null, descricao: it.descricao ?? null, quantidade: it.quantidade ?? 0, valor: it.valor ?? 0, valor_total: it.valorTotal ?? 0, unidade: it.unidade ?? null, cfop: it.cfop ?? null, ncm: it.classificacaoFiscal ?? null, peso_bruto: it.pesoBruto ?? null, icms_valor: it.impostos?.icms?.valor ?? null, icms_aliquota: it.impostos?.icms?.aliquota ?? null, })) : null;

          // XML/PDF
          if (d.xml)      nf.xml     = d.xml;
          if (d.linkPDF)  nf.linkPDF = d.linkPDF;
          if (d.linkDanfe && !nf.linkPDF) nf.linkPDF = d.linkDanfe;

          // DUPLICATAS: payload cru do Bling. Array vazio significa "NF sem parcela"
          // (à vista/bonificação), mas duplicatas_sync_em preenchido prova que o
          // detalhe foi lido. NULL em ambos significa "nunca passou por este sync".
          nf._duplicatas = Array.isArray(d.parcelas) ? d.parcelas : [];
          nf._duplicatasSyncEm = new Date().toISOString();


          // Pedido linkage (aproveita enquanto já temos o detalhe)
          if (semPedido) {
            pedido_venda_id = await resolvePedidoId(supabase, d.numeroPedidoLoja);
            if (!pedido_venda_id && d.pedidoVenda?.numero) {
              pedido_venda_id = await resolvePedidoId(supabase, d.pedidoVenda.numero);
            }
            if (!pedido_venda_id && d.pedidoVenda?.id) {
              const { data: rm } = await supabase
                .from("pedido_remessa").select("pedido_id")
                .eq("bling_pedido_id", String(d.pedidoVenda.id))
                .neq("status", "cancelada").maybeSingle();
              pedido_venda_id = rm?.pedido_id ?? null;
            }

            // Fallback 4: pedidoVenda.id → pedidos.bling_id_destino
            // Cobre NFs nascidas diretamente do pedido no Bling (fluxo a partir de jun/2026)
            if (!pedido_venda_id && d.pedidoVenda?.id) {
              const { data: pp } = await supabase
                .from("pedidos")
                .select("id")
                .eq("bling_id_destino", String(d.pedidoVenda.id))
                .maybeSingle();
              pedido_venda_id = pp?.id ?? null;
            }
          }
        }
      } catch (e) {
        // FAIL-LOUD por NF: loga e conta, mas nao aborta o sync inteiro
        st.errosDetalhe++;
        console.error(`detalhe /nfe/${nf.id} falhou: ${(e as Error).message}`);
      }

    }

    // Vínculo resolvido AGORA nesta execução (antes de preservar o existente)
    const vinculoNovo = !!pedido_venda_id;

    // Preserva pedido_venda_id já gravado no banco
    if (!pedido_venda_id && existing?.pedido_venda_id) {
      pedido_venda_id = existing.pedido_venda_id;
    }

    // Valor: nunca sobrescreve com zero se já existe valor no banco (evita regressão)
    const valorNota = (nf._valorResolvido != null && nf._valorResolvido > 0)
      ? nf._valorResolvido
      : (Number(existing?.valor_nota) > 0 ? Number(existing.valor_nota) : 0);

    // Frete: só atualiza se veio algo do detalhe
    const valorFrete = (nf._valorFrete != null && nf._valorFrete > 0)
      ? nf._valorFrete
      : (Number(existing?.valor_frete) > 0 ? Number(existing.valor_frete) : null);

    const transportadoraNome = nf._transportadoraNome
      ?? existing?.transportadora_nome
      ?? null;

    const registro: any = {
      bling_id:            blingId,
      numero:              nf.numero != null ? String(nf.numero) : null,
      serie:               serieDetalhe ?? (nf.serie != null ? String(nf.serie) : null) ?? existing?.serie ?? null,
      chave_acesso:        nf.chaveAcesso || null,
      tipo:                nf.tipo === 0 ? "entrada" : "saida",
      situacao:            situacaoDetalhe ?? SITUACAO_MAP[Number(sitNum)] ?? String(sitNum || ""),
      data_emissao:        parseBlingDate(nf.dataEmissao),
      data_saida:          parseBlingDate(nf.dataOperacao),
      valor_nota:          valorNota,
      valor_frete:         valorFrete,
      transportadora_nome: transportadoraNome,
      transportadora_cnpj: nf._transportadoraCnpj ?? existing?.transportadora_cnpj ?? null, transporte_raw: nf._transporteRaw ?? existing?.transporte_raw ?? null,
      tipo_venda: nf._tipoVenda ?? existing?.tipo_venda ?? null,
      itens_json: nf._itens ?? existing?.itens_json ?? null,
      parceiro_id,
      xml_url:             nf.xml     ?? existing?.xml_url ?? null,
      pdf_url:             nf.linkPDF ?? existing?.pdf_url ?? null,
      // RAW-NÃO-EMAGRECE: o objeto da listagem é mais pobre que o do detalhe.
      // Só sobrescreve o raw quando o detalhe foi realmente buscado nesta execução.
      raw:                 (nf._itens ? nf : (existing?.raw ?? nf)),

      origem:              "bling",
      updated_at:          new Date().toISOString(),
      numero_pedido_loja:        numeroPedidoLojaRaw ?? existing?.numero_pedido_loja ?? null,
      bling_pedido_venda_numero: pedidoVendaNumeroRaw ?? existing?.bling_pedido_venda_numero ?? null,
      bling_pedido_venda_id:     pedidoVendaBlingIdRaw ?? existing?.bling_pedido_venda_id ?? null,
      duplicatas:                nf._duplicatas ?? existing?.duplicatas ?? null,
      duplicatas_sync_em:        nf._duplicatasSyncEm ?? existing?.duplicatas_sync_em ?? null,
    };
    if (pedido_venda_id) registro.pedido_venda_id = pedido_venda_id;

    if (vinculoNovo) {
      registro.vinculo_origem = 'bling';
      registro.vinculo_em = new Date().toISOString();
      try {
        const { data: ped } = await supabase
          .from("pedidos").select("id_externo").eq("id", pedido_venda_id).maybeSingle();
        if (ped?.id_externo) registro.vinculo_pedido_ref = String(ped.id_externo);
      } catch (_) { /* ref é opcional — não quebra o sync */ }
    }

    if (existing) {
      const { error: updErr } = await supabase.from("nfs_emitidas").update(registro).eq("id", existing.id);
      if (updErr) throw new Error("UPDATE nfs_emitidas: " + updErr.message);
      st.atualizados++;

      // NF virou cancelada. O estorno automatico do estoque, titulos e estagio do pedido
      // agora eh feito pelo trigger trg_nf_cancelada_propaga (via fn_nf_cancelada_propagar).
      // Esse trigger tem uma guarda: se houver titulo PAGO ou adiantamento com saldo, ele NAO
      // propaga — grava evento e devolve bloqueado. Portanto o achado aqui soh nasce quando
      // existem movimentos originais de baixa E nao existe a contrapartida de estorno.
      if (existing.situacao === "autorizada" && registro.situacao === "cancelada") {
        st.canceladasDetectadas++;
        const numeroNf = registro.numero ?? existing.numero ?? null;
        try {
          const { data: movsOriginais } = await supabase
            .from("movimentacao_estoque")
            .select("id, quantidade")
            .eq("nf_saida_id", existing.id)
            .in("origem", ["nf_emissao", "transferencia_cd"]);

          const { data: estornoExistente } = await supabase
            .from("movimentacao_estoque")
            .select("id")
            .eq("nf_saida_id", existing.id)
            .eq("origem", "estorno_nf_cancelada")
            .limit(1);

          if (estornoExistente && estornoExistente.length > 0) {
            console.log(`cancelamento NF ${numeroNf ?? existing.id}: propagacao automatica ja estornou o estoque.`);
          } else if (movsOriginais && movsOriginais.length > 0) {
            const agora = new Date().toISOString();
            const soma = movsOriginais.reduce((acc: number, m: any) => acc + Number(m.quantidade || 0), 0);
            const { error: achErr } = await supabase.from("auditoria_achado").insert({
              regra_slug: "nf-cancelada-com-baixa-de-estoque",
              chave: String(numeroNf ?? existing.id),
              entidade: "nf",
              valor: -soma,
              detalhe: `NF ${numeroNf ?? existing.id} cancelada mas a propagacao automatica NAO estornou o estoque (${movsOriginais.length} movimentos originais, nenhum estorno). Provavel bloqueio por dinheiro dentro — ver pedido_eventos.`,
              primeira_vez_em: agora,
              ultima_vez_em: agora,
              vezes_visto: 1,
              situacao: "aberto",
            });
            if (achErr) console.error(`achado nf-cancelada-com-baixa-de-estoque [nf=${numeroNf ?? existing.id}]: ${achErr.message}`);
          }
        } catch (e) {
          console.error(`checagem de estoque da NF cancelada ${numeroNf ?? existing.id} falhou: ${(e as Error).message}`);
        }
      }
    } else {
      const { error: insErr } = await supabase.from("nfs_emitidas").insert(registro);
      if (insErr) throw new Error("INSERT nfs_emitidas [bling_id=" + blingId + "]: " + insErr.message);
      st.criados++;
    }

    // CACHE-NF-NO-SYNC (03/11/2026): copia XML/PDF para o Storage `contabil`
    // (pacote do contador). Best-effort: erro vai para arquivos_erro e não
    // derruba o sync. Só NF autorizada/cancelada ainda sem arquivo e sem erro
    // anterior (as que falharam ficam para o retrofit com incluir_falhas);
    // cancelamento recém-detectado regrava para pegar o estado novo.
    const virouCancelada = existing?.situacao === "autorizada" && registro.situacao === "cancelada";
    if (registro.situacao === "autorizada" || registro.situacao === "cancelada") {
      try {
        const { data: row } = await supabase.from("nfs_emitidas")
          .select("id, bling_id, numero, serie, pdf_url, xml_url, data_emissao, situacao, chave_acesso, xml_storage_path, pdf_storage_path, arquivos_erro")
          .eq("bling_id", blingId).maybeSingle();
        const falta = row && (!row.xml_storage_path || !row.pdf_storage_path) && !row.arquivos_erro;
        if (row && !semDocumentoFiscal(row) && (falta || virouCancelada)) await cachearNfSaida(supabase, row);
      } catch (e) {
        const msg = (e as Error).message;
        console.error(`[cache-nf] NF ${registro.numero ?? blingId}: ${msg}`);
        await supabase.from("nfs_emitidas").update({ arquivos_erro: msg.slice(0, 1000) }).eq("bling_id", blingId);
      }
    }

  } catch (e) {
    st.erros++;
    st.ultimoErro = `item ${nf?.id}: ${(e as Error).message}`;
  }
}

/** Sync dirigido: GET /nfe/{id} e aplica exatamente a regra da varredura. */
export async function sincronizarNfePorId(supabase: any, client: BlingClient, blingId: string) {
  const det = await client.get(`/nfe/${encodeURIComponent(blingId)}`);
  const nf = det?.data;
  if (!nf?.id) throw new Error(`Bling nao devolveu a NF ${blingId}`);
  const st = novoEstadoNfe();
  await processarNfItem(supabase, client, nf, st);
  if (st.erros > 0) throw new Error(st.ultimoErro || `falha ao gravar NF ${blingId}`);
  return { criada: st.criados > 0, atualizada: st.atualizados > 0, erroDetalhe: st.errosDetalhe > 0 };
}

// Situacao real a partir do detalhe — mesma regra do processarNfItem (cancelamento tem precedencia).
export function situacaoRealDetalhe(d: any): string | null {
  const n = typeof d?.situacao === "object" ? d.situacao?.valor : d?.situacao;
  if (detectarCancelamento(d).cancelada || SITUACAO_MAP[Number(n)] === "cancelada") return "cancelada";
  return n != null ? (SITUACAO_MAP[Number(n)] ?? null) : null;
}
