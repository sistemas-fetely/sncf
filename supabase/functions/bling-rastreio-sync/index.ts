import { filtrarPedidosRastreio } from "../_shared/pedido-tiktok.ts";
// bling-rastreio-sync: busca o codigo de rastreio SRO dos pedidos em transporte
// via Correios, lendo a etiqueta PDF gerada na integracao de logistica do Bling.
// Fontes: B2B e transferências internas (canal 'interno') (pedido_remessa.bling_pedido_id)
// e B2C (bling_pedido_fila_b2c).
//
// Fluxo por pedido:
//   1. GET /logisticas/etiquetas?formato=PDF&idsVendas[]={bling_pedido_id}
//      ou GET /nfe/{id} + /logisticas/objetos/{id} para NF substituta autorizada
//   2. 404 / lista vazia -> pula (pedido sem etiqueta na integracao Correios do Bling)
//   3. Baixa o PDF (URL assinada, sem auth) e extrai o texto
//   4. Regex SRO: [A-Z]{2}\d{9}BR -> chama fn_registrar_rastreio_pedido (valida + upsert)
//
// Pedido com CD do estabelecimento SP e pulado: o codigo vem do SNCF (pre-postagem/Mesa) (pulado_mesa_sp).
// Ordem: mais recente primeiro; pedido faturado há mais de 15 dias sem etiqueta sai da varredura.
//
// Rate limit Bling: 3 req/s -> ~450ms de espera entre chamadas.
// Auth: x-cron-secret (pg_cron) contra get_vault_secret('SYNC_CRON_SECRET'),
//       ou usuario autenticado (disparo manual).

import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { extractText } from "npm:unpdf@1";
import { ensureFreshToken, makeBlingClient } from "../_shared/bling/bling-client.ts";
import {
  caminhoEtiquetaVenda,
  codigoHistorico,
  devolucaoSubstitutaElegivel,
  lerRastreiosNf,
  selecionarNfTransferencia,
  type FonteEtiqueta,
} from "./etiqueta.ts";

const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };
const ESPERA_ENTRE_CHAMADAS_MS = 450;
const LIMITE_PADRAO = 100; // guardrail de tempo de execucao (cada pedido ~1-3s)
// Pedido faturado há mais de 15 dias sem etiqueta no Bling sai da varredura
// (não vai ter etiqueta; evita ocupar vaga).
const JANELA_DIAS_SEM_ETIQUETA = 15;
// Janela de estagios B2C elegiveis (faturamento -> entrega em curso)
const ESTAGIOS_B2C_RASTREIO = ["em_separacao", "pre_faturamento", "faturado", "em_transporte"];

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Resultado = {
  pedido_id: string;
  bling_pedido_id: string | null;
  bling_nf_id?: string | null;
  resultado: "registrado" | "sem_etiqueta" | "sem_codigo" | "historico_ignorado" | "erro";
  codigo: string | null;
  detalhe: string | null;
};

type NfSubstituta = {
  blingId: string;
  autorizadaEm: string | null;
};

/** Extrai o codigo SRO do texto da etiqueta. Ignora espacos/quebras que o
 *  parser de PDF pode injetar entre caracteres. */
function acharCodigoSro(texto: string): string | null {
  const compacto = texto.toUpperCase().replace(/\s+/g, "");
  const m = compacto.match(/[A-Z]{2}\d{9}BR/);
  return m ? m[0] : null;
}

/** Servico Correios a partir do texto da etiqueta (valores alinhados ao que
 *  ja existe em pedido_rastreamento.servico). */
function detectarServico(texto: string): string | null {
  const t = texto.toUpperCase();
  if (t.includes("SEDEX")) return "SEDEX";
  if (/\bPAC\b/.test(t)) return "ENCOMENDA PAC";
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function urlPdfDaEtiqueta(resp: any): string | null {
  const lista = Array.isArray(resp?.data) ? resp.data : [];
  for (const item of lista) {
    const cand = item?.link ?? item?.url ?? item?.pdf ?? null;
    if (typeof cand === "string" && cand.startsWith("http")) return cand;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Auth: x-cron-secret (cron) OU usuario autenticado (disparo manual)
  const cronSecret = req.headers.get("x-cron-secret");
  let autorizado = false;
  if (cronSecret) {
    const { data: expected } = await supabase.rpc("get_vault_secret", {
      p_name: "SYNC_CRON_SECRET",
    });
    if (expected && cronSecret === String(expected)) autorizado = true;
  }
  if (!autorizado) {
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data } = await userClient.auth.getUser();
      if (data?.user) autorizado = true;
    }
  }
  if (!autorizado) {
    return new Response(JSON.stringify({ erro: "Não autorizado" }), {
      status: 401,
      headers: jsonHeaders,
    });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const limite = Number.isFinite(body?.limite) && body.limite > 0
      ? Math.min(Number(body.limite), 100)
      : LIMITE_PADRAO;
    const pedidoIdFiltro = body?.pedido_id == null ? null : String(body.pedido_id).trim();
    if (pedidoIdFiltro && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pedidoIdFiltro)) {
      return new Response(JSON.stringify({ erro: "pedido_id deve ser um UUID válido" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }

    // 1. Transportadora "Correios" em parceiros_comerciais
    const { data: correios, error: errCorr } = await supabase
      .from("parceiros_comerciais")
      .select("id")
      .or("nome_fantasia.ilike.%correio%,razao_social.ilike.%correio%");
    if (errCorr) throw new Error(`erro ao localizar transportadora Correios: ${errCorr.message}`);
    const correiosIds = (correios ?? []).map((r: { id: string }) => r.id);
    if (correiosIds.length === 0) {
      return new Response(
        JSON.stringify({ erro: "Nenhum parceiro 'Correios' encontrado em parceiros_comerciais" }),
        { status: 409, headers: jsonHeaders },
      );
    }

    // 2. Remessas com bling_pedido_id de pedidos B2B e transferências internas
    //    (canal 'interno') em transporte via Correios
    const { data: remessas, error: errRem } = await supabase
      .from("pedido_remessa")
      .select("pedido_id, bling_pedido_id, pedidos!inner(id, canal, estagio, transportadora_id)")
      .not("bling_pedido_id", "is", null)
      .in("pedidos.canal", ["B2B", "interno"])
      .eq("pedidos.estagio", "em_transporte")
      .in("pedidos.transportadora_id", correiosIds);
    if (errRem) throw new Error(`erro ao buscar remessas: ${errRem.message}`);

    // 2b. Fonte B2C: fila bling_pedido_fila_b2c — pedidos sem remessa, cujo
    //     bling_pedido_id existe quando status='enviado'. O pedido interno B2C
    //     casa por id_externo = 'SHP-' + order_name (sem '#'), formato gravado
    //     por fn_nascer_pedido_b2c.
    const fontes: { pedido_id: string; bling_pedido_id: string }[] = (remessas ?? [])
      // deno-lint-ignore no-explicit-any -- consulta sem tipos gerados nas edges
      .filter((r: any) => r.bling_pedido_id != null)
      // deno-lint-ignore no-explicit-any
      .map((r: any) => ({ pedido_id: r.pedido_id as string, bling_pedido_id: String(r.bling_pedido_id) }));

    const { data: filaB2c, error: errFila } = await supabase
      .from("bling_pedido_fila_b2c")
      .select("shopify_pedido_id, pedido_id, order_name, bling_pedido_id")
      .not("bling_pedido_id", "is", null);
    if (errFila) throw new Error(`erro ao buscar fila B2C: ${errFila.message}`);

    // Venda direta (pedido nasce no SNCF, sem Shopify): a fila já traz o
    // pedido_id, mas nao traz o estagio — sem filtrar, a sync consultaria no
    // Bling pedido ja entregue/cancelado. Filtra em pedidos (canal B2C + janela
    // de estagios) numa unica query e so usa os ids que voltarem elegiveis.
    const vendaDireta = (filaB2c ?? [])
      // deno-lint-ignore no-explicit-any -- consulta sem tipos gerados nas edges
      .filter((f: any) => !f.shopify_pedido_id && f.pedido_id && f.bling_pedido_id)
      // deno-lint-ignore no-explicit-any
      .map((f: any) => ({ pedido_id: String(f.pedido_id), bling_pedido_id: String(f.bling_pedido_id) }));
    if (vendaDireta.length > 0) {
      const { data: pedidosVD, error: errVD } = await supabase
        .from("pedidos")
        .select("id")
        .eq("canal", "B2C")
        .in("estagio", ESTAGIOS_B2C_RASTREIO)
        .in("id", [...new Set(vendaDireta.map((f) => f.pedido_id))]);
      if (errVD) throw new Error(`erro ao buscar pedidos de venda direta: ${errVD.message}`);
      const elegiveis = new Set((pedidosVD ?? []).map((p: { id: string }) => p.id));
      for (const f of vendaDireta) {
        if (elegiveis.has(f.pedido_id)) fontes.push(f);
      }
    }

    const b2cExternos = (filaB2c ?? [])
      // deno-lint-ignore no-explicit-any
      .filter((f: any) => !(!f.shopify_pedido_id && f.pedido_id) && !!f.bling_pedido_id && !!f.order_name)
      // deno-lint-ignore no-explicit-any
      .map((f: any) => ({
        id_externo: `SHP-${String(f.order_name).replace(/#/g, "").trim()}`,
        bling_pedido_id: String(f.bling_pedido_id),
      }));
    if (b2cExternos.length > 0) {
      const { data: pedidosB2c, error: errB2c } = await supabase
        .from("pedidos")
        .select("id, id_externo")
        .eq("canal", "B2C")
        .in("estagio", ESTAGIOS_B2C_RASTREIO)
        .in("id_externo", b2cExternos.map((f) => f.id_externo));
      if (errB2c) throw new Error(`erro ao buscar pedidos B2C: ${errB2c.message}`);
      const pedidoPorIdExterno = new Map<string, string>();
      // deno-lint-ignore no-explicit-any
      for (const p of pedidosB2c ?? []) {
        if (p.id_externo) pedidoPorIdExterno.set(p.id_externo as string, p.id as string);
      }
      for (const f of b2cExternos) {
        const pedidoId = pedidoPorIdExterno.get(f.id_externo);
        if (pedidoId) fontes.push({ pedido_id: pedidoId, bling_pedido_id: f.bling_pedido_id });
      }
    }

    // 2c. NF substituta de reenvio/refaturamento: criada direto pelo SNCF, sem
    // pedido de venda novo no Bling. Ela é fonte própria e SUBSTITUI o pedido de
    // venda antigo na busca, mesmo sem fila B2C ou pedido_remessa.
    let consultaDevolucoes = supabase
      .from("devolucao")
      .select("pedido_id, nf_substituta_id, finalidade, desfecho, reenvio_em, criado_em")
      .not("nf_substituta_id", "is", null)
      .neq("status", "cancelada");
    if (pedidoIdFiltro) consultaDevolucoes = consultaDevolucoes.eq("pedido_id", pedidoIdFiltro);
    const { data: devolucoes, error: errDevolucoes } = await consultaDevolucoes;
    if (errDevolucoes) throw new Error(`erro ao buscar NFs substitutas: ${errDevolucoes.message}`);

    // deno-lint-ignore no-explicit-any -- consulta sem tipos gerados nas edges
    const devolucoesElegiveis = (devolucoes ?? []).filter((d: any) =>
      d.pedido_id && d.nf_substituta_id && devolucaoSubstitutaElegivel(d)
    );
    const nfIds = [...new Set(devolucoesElegiveis.map((d: { nf_substituta_id: string }) => d.nf_substituta_id))];
    const nfSubstitutaPorPedido = new Map<string, NfSubstituta>();
    if (nfIds.length > 0) {
      const { data: nfs, error: errNfs } = await supabase
        .from("nfs_emitidas")
        .select("id, pedido_venda_id, bling_id, autorizada_em")
        .in("id", nfIds)
        .eq("situacao", "autorizada")
        .is("anulada_por_devolucao_em", null)
        .is("substituida_por_nf_id", null)
        .not("bling_id", "is", null);
      if (errNfs) throw new Error(`erro ao conferir NFs substitutas: ${errNfs.message}`);
      // deno-lint-ignore no-explicit-any
      const nfPorId = new Map<string, any>((nfs ?? []).map((n: any) => [String(n.id), n]));

      const idsPedidos = [...new Set(devolucoesElegiveis.map((d: { pedido_id: string }) => d.pedido_id))];
      const { data: pedidosSubstituta, error: errPedidosSubstituta } = await supabase
        .from("pedidos")
        .select("id")
        .eq("canal", "B2C")
        .in("estagio", ["em_separacao", "faturado", "em_transporte"])
        .in("id", idsPedidos);
      if (errPedidosSubstituta) throw new Error(`erro ao conferir pedidos com NF substituta: ${errPedidosSubstituta.message}`);
      const pedidosElegiveis = new Set((pedidosSubstituta ?? []).map((p: { id: string }) => p.id));

      devolucoesElegiveis.sort((a: { reenvio_em: string | null; criado_em: string | null }, b: { reenvio_em: string | null; criado_em: string | null }) =>
        Date.parse(b.reenvio_em ?? b.criado_em ?? "") - Date.parse(a.reenvio_em ?? a.criado_em ?? "")
      );
      // deno-lint-ignore no-explicit-any
      for (const d of devolucoesElegiveis as any[]) {
        const nf = nfPorId.get(String(d.nf_substituta_id));
        if (!nf || nf.pedido_venda_id !== d.pedido_id || !pedidosElegiveis.has(d.pedido_id)) continue;
        if (!nfSubstitutaPorPedido.has(d.pedido_id)) {
          nfSubstitutaPorPedido.set(d.pedido_id, {
            blingId: String(nf.bling_id),
            autorizadaEm: nf.autorizada_em ? String(nf.autorizada_em) : null,
          });
        }
      }
    }

    // 2d. Fonte nf_transferencia: transferência interna (canal 'interno') em
    //     transporte via Correios SEM pedido de venda no Bling (fora das fontes
    //     de pedido_remessa). O rastreio vem da NF (transporte.volumes -> objeto).
    let consultaInternos = supabase
      .from("pedidos")
      .select("id")
      .eq("canal", "interno")
      .eq("estagio", "em_transporte")
      .in("transportadora_id", correiosIds);
    if (pedidoIdFiltro) consultaInternos = consultaInternos.eq("id", pedidoIdFiltro);
    const { data: internos, error: errInternos } = await consultaInternos;
    if (errInternos) throw new Error(`erro ao buscar transferências sem venda: ${errInternos.message}`);
    const pedidosComVenda = new Set(fontes.map((f) => f.pedido_id));
    const idsInternosSemVenda = (internos ?? [])
      .map((p: { id: string }) => String(p.id))
      .filter((id: string) => !pedidosComVenda.has(id));
    let nfTransferenciaPorPedido = new Map<string, string>();
    if (idsInternosSemVenda.length > 0) {
      const { data: nfsTrs, error: errNfsTrs } = await supabase
        .from("nfs_emitidas")
        .select("id, pedido_venda_id, bling_id, situacao, substituida_por_nf_id, anulada_por_devolucao_em, autorizada_em")
        .in("pedido_venda_id", idsInternosSemVenda)
        .eq("situacao", "autorizada")
        .is("anulada_por_devolucao_em", null)
        .is("substituida_por_nf_id", null)
        .not("bling_id", "is", null);
      if (errNfsTrs) throw new Error(`erro ao buscar NFs de transferência: ${errNfsTrs.message}`);
      nfTransferenciaPorPedido = selecionarNfTransferencia(idsInternosSemVenda, pedidosComVenda, nfsTrs ?? []);
    }
    const candidatos_nf_transferencia = nfTransferenciaPorPedido.size;

    // Agrupa pedidos de venda por pedido. NF substituta tem prioridade exclusiva:
    // o id da venda original nunca é consultado para esse pedido.
    const porPedido = new Map<string, string[]>();
    for (const f of fontes) {
      if (pedidoIdFiltro && f.pedido_id !== pedidoIdFiltro) continue;
      if (nfSubstitutaPorPedido.has(f.pedido_id)) continue;
      const lista = porPedido.get(f.pedido_id) ?? [];
      if (!lista.includes(f.bling_pedido_id)) lista.push(f.bling_pedido_id);
      porPedido.set(f.pedido_id, lista);
    }
    for (const pedidoId of nfSubstitutaPorPedido.keys()) {
      if (!porPedido.has(pedidoId)) porPedido.set(pedidoId, []);
    }
    for (const pedidoId of nfTransferenciaPorPedido.keys()) {
      if (!porPedido.has(pedidoId)) porPedido.set(pedidoId, []);
    }

    // TikTok via Shopify: nenhuma fonte (venda, NF substituta ou TRS) lê etiqueta.
    const pulados_tiktok: { pedido_id: string; motivo: string }[] = [];
    if (porPedido.size > 0) {
      const { data: internos, error: eInternos } = await supabase.from("pedidos")
        .select("id, id_externo").in("id", [...porPedido.keys()]);
      if (eInternos) throw new Error(`ler identidade dos pedidos: ${eInternos.message}`);
      const porNome = new Map<string, string>();
      for (const p of internos ?? []) {
        if (String(p.id_externo ?? "").startsWith("SHP-")) {
          const nome = String(p.id_externo).slice(4);
          porNome.set(nome, p.id);
          porNome.set(`#${nome}`, p.id);
        }
      }
      const porShopify = new Map<string, string>();
      for (const f of filaB2c ?? []) {
        const id = f.pedido_id || porNome.get(String(f.order_name ?? ""));
        if (id && f.shopify_pedido_id) porShopify.set(String(f.shopify_pedido_id), id);
      }
      const espelhos: { shopify_id: string; order_name: string; wns_pedido_id: string | null; payment_method_raw: string | null; tags: unknown }[] = [];
      for (const [campo, valores] of [["order_name", [...porNome.keys()]], ["shopify_id", [...porShopify.keys()]], ["wns_pedido_id", [...porPedido.keys()]]] as const) {
        if (!valores.length) continue;
        const { data, error } = await supabase.from("shopify_pedidos")
          .select("shopify_id, order_name, wns_pedido_id, payment_method_raw, tags").in(campo, valores);
        if (error) throw new Error(`ler origem TikTok: ${error.message}`);
        espelhos.push(...(data ?? []));
      }
      filtrarPedidosRastreio(espelhos, (p, motivo) => {
        const id = p.wns_pedido_id || porShopify.get(String(p.shopify_id)) || porNome.get(p.order_name);
        if (id && porPedido.delete(id)) {
          pulados_tiktok.push({ pedido_id: id, motivo });
          console.log("[bling-rastreio-sync]", id, motivo);
        }
      });
    }

    // 3. Só rastreio vigente resolve o pedido; o histórico não impede buscar o reenvio.
    const pedidoIds = [...porPedido.keys()];
    let jaResolvidos = new Set<string>();
    if (pedidoIds.length > 0) {
      const { data: rastreios, error: errRas } = await supabase
        .from("vw_pedido_rastreio_vigente")
        .select("pedido_id")
        .in("pedido_id", pedidoIds);
      if (errRas) throw new Error(`erro ao buscar rastreios existentes: ${errRas.message}`);
      jaResolvidos = new Set((rastreios ?? []).map((r: { pedido_id: string }) => r.pedido_id));
      for (const pedidoId of jaResolvidos) porPedido.delete(pedidoId);
    }

    // 3a'. CD SP (29/10/2026 ETIQUETA-CORREIOS-SNCF): pedido cujo CD de expedição pertence ao
    // estabelecimento Site SP (Site SP / Show Room) tem o código definido pelo SNCF (pré-postagem
    // ou bipe da Mesa) desde o nascimento — antes a trava olhava evento mesa_sp e perdia a corrida
    // com a pré-postagem automática do Bling (VD-0047).
    let pulado_mesa_sp = 0;
    {
      const { data: cds, error: errCd } = await supabase
        .from("centro_distribuicao")
        .select("id, codigo, centro_fiscal_id");
      if (errCd) throw new Error(`erro ao ler CDs: ${errCd.message}`);
      const siteSp = (cds ?? []).find((c: { codigo: string }) => c.codigo === "SITE-SP") as { id: string } | undefined;
      if (!siteSp) throw new Error("CD SITE-SP não encontrado — não dá pra separar pedidos SP");
      const cdsSp = new Set(
        (cds ?? [])
          .filter((c: { id: string; centro_fiscal_id: string | null }) => (c.centro_fiscal_id ?? c.id) === siteSp.id)
          .map((c: { id: string }) => c.id),
      );
      const ids = [...porPedido.keys()];
      for (let i = 0; i < ids.length; i += 200) {
        const { data: ps, error: errP } = await supabase
          .from("pedidos")
          .select("id, origem_centro_id")
          .in("id", ids.slice(i, i + 200));
        if (errP) throw new Error(`erro ao checar CD dos pedidos: ${errP.message}`);
        for (const p of ps ?? []) {
          // A etiqueta da NF substituta pertence à própria NF; a exceção da Mesa
          // SP vale somente para a fonte venda (busca pelo pedido de venda);
          // nf_substituta e nf_transferencia nunca são puladas.
          if (!nfSubstitutaPorPedido.has(String(p.id)) && !nfTransferenciaPorPedido.has(String(p.id)) && p.origem_centro_id && cdsSp.has(String(p.origem_centro_id)) && porPedido.delete(String(p.id))) {
            pulado_mesa_sp++;
          }
        }
      }
    }

    // 3b. Janela + ordem: busca as datas de referência dos candidatos numa única
    // query. Data de referência = faturado_em ?? estagio_atualizado_em.
    const idsCandidatos = [...porPedido.keys()];
    const dataRef = new Map<string, number | null>();
    if (idsCandidatos.length > 0) {
      const { data: datasPedidos, error: errDatas } = await supabase
        .from("pedidos")
        .select("id, faturado_em, estagio_atualizado_em")
        .in("id", idsCandidatos);
      if (errDatas) throw new Error(`erro ao buscar datas dos candidatos: ${errDatas.message}`);
      // deno-lint-ignore no-explicit-any -- consulta sem tipos gerados nas edges
      for (const p of datasPedidos ?? []) {
        const ref = (p.faturado_em ?? p.estagio_atualizado_em ?? null) as string | null;
        const t = ref ? Date.parse(String(ref)) : NaN;
        dataRef.set(p.id as string, Number.isFinite(t) ? t : null);
      }
      // A referência da substituta é a autorização da NF nova, não o faturamento
      // antigo — assim a janela de 15 dias não elimina um reenvio elegível.
      for (const [pedidoId, nf] of nfSubstitutaPorPedido) {
        if (!porPedido.has(pedidoId)) continue;
        const t = nf.autorizadaEm ? Date.parse(nf.autorizadaEm) : NaN;
        if (Number.isFinite(t)) dataRef.set(pedidoId, t);
      }
    }

    // Descarta pedidos faturados ha mais de JANELA_DIAS_SEM_ETIQUETA dias: nao vao
    // ter etiqueta no Bling e só ocupariam vaga. Pedido sem data permanece.
    const corte = Date.now() - JANELA_DIAS_SEM_ETIQUETA * 86400000;
    let fora_da_janela = 0;
    const ordenados = idsCandidatos
      .filter((id) => {
        const t = dataRef.get(id) ?? null;
        if (t === null) return true;
        if (t < corte) {
          fora_da_janela++;
          return false;
        }
        return true;
      })
      // mais recente primeiro; sem data vai pro fim
      .sort((a, b) => {
        const ta = dataRef.get(a) ?? null;
        const tb = dataRef.get(b) ?? null;
        if (ta === null && tb === null) return 0;
        if (ta === null) return 1;
        if (tb === null) return -1;
        return tb - ta;
      });

    // Retoma o par [pedido_id, blingIds] na ordem acima (mesmo formato de antes,
    // para o loop de processamento nao mudar).
    const pendentes = ordenados
      .slice(0, limite)
      .map((id) => [id, porPedido.get(id) ?? []] as [string, string[]]);

    // Corte histórico por pedido: qualquer código criado até o último reenvio_em
    // (ou sem data, que não pode ser provado novo) jamais volta pela sincronização.
    const historicosPorPedido = new Map<string, Set<string>>();
    const idsPendentes = pendentes.map(([pedidoId]) => pedidoId);
    if (idsPendentes.length > 0) {
      const { data: reenvios, error: errReenvios } = await supabase
        .from("devolucao")
        .select("pedido_id, reenvio_em")
        .in("pedido_id", idsPendentes)
        .not("reenvio_em", "is", null);
      if (errReenvios) throw new Error(`erro ao buscar cortes de reenvio: ${errReenvios.message}`);
      const corteReenvio = new Map<string, number>();
      // deno-lint-ignore no-explicit-any
      for (const d of reenvios ?? []) {
        const t = Date.parse(String((d as any).reenvio_em));
        const pedidoId = String((d as any).pedido_id);
        if (Number.isFinite(t) && t > (corteReenvio.get(pedidoId) ?? -Infinity)) corteReenvio.set(pedidoId, t);
      }
      if (corteReenvio.size > 0) {
        const { data: rastreiosExistentes, error: errExistentes } = await supabase
          .from("pedido_rastreamento")
          .select("pedido_id, codigo_rastreio, criado_em")
          .in("pedido_id", [...corteReenvio.keys()]);
        if (errExistentes) throw new Error(`erro ao conferir rastreios históricos: ${errExistentes.message}`);
        // deno-lint-ignore no-explicit-any
        for (const r of rastreiosExistentes ?? []) {
          const pedidoId = String((r as any).pedido_id);
          const criadoEm = (r as any).criado_em ? Date.parse(String((r as any).criado_em)) : NaN;
          if (!Number.isFinite(criadoEm) || criadoEm <= (corteReenvio.get(pedidoId) ?? -Infinity)) {
            const lista = historicosPorPedido.get(pedidoId) ?? new Set<string>();
            lista.add(String((r as any).codigo_rastreio).trim().toUpperCase());
            historicosPorPedido.set(pedidoId, lista);
          }
        }
      }
    }

    if (pendentes.length === 0) {
      return new Response(
        JSON.stringify({
          ok: true,
          candidatos: pedidoIds.length,
          candidatos_nf_transferencia,
          fora_da_janela,
          pulado_mesa_sp,
          pulados_tiktok,
          processados: 0,
          resultados: [],
        }),
        { status: 200, headers: jsonHeaders },
      );
    }

    // 4. Cliente Bling
    const { data: cfg } = await supabase
      .from("integracoes_config")
      .select("*")
      .eq("sistema", "bling")
      .maybeSingle();
    if (!cfg || !cfg.access_token) {
      return new Response(JSON.stringify({ erro: "Bling não conectado" }), {
        status: 409,
        headers: jsonHeaders,
      });
    }
    const freshToken = await ensureFreshToken(supabase, cfg);
    const bling = makeBlingClient(supabase, cfg, freshToken);

    // 5. Processa pedido a pedido, respeitando rate limit
    const resultados: Resultado[] = [];
    let primeiraChamada = true;
    const getBling = async (caminho: string) => {
      if (!primeiraChamada) await dormir(ESPERA_ENTRE_CHAMADAS_MS);
      primeiraChamada = false;
      return await bling.get(caminho);
    };

    for (const [pedidoId, blingIds] of pendentes) {
      const nfSubstituta = nfSubstitutaPorPedido.get(pedidoId);
      const nfTransferencia = nfTransferenciaPorPedido.get(pedidoId);
      const fontesEtiqueta: FonteEtiqueta[] = nfSubstituta
        ? [{ tipo: "nf_substituta", id: nfSubstituta.blingId }]
        : nfTransferencia
        ? [{ tipo: "nf_transferencia", id: nfTransferencia }]
        : blingIds.map((id) => ({ tipo: "venda", id }));

      for (const fonte of fontesEtiqueta) {
        const blingId = fonte.id;
        const base = {
          pedido_id: pedidoId,
          bling_pedido_id: fonte.tipo === "venda" ? blingId : null,
          bling_nf_id: fonte.tipo !== "venda" ? blingId : null,
        };
        const registrarResultado = (resultado: Resultado["resultado"], codigo: string | null, detalhe: string | null) => {
          resultados.push({ ...base, resultado, codigo, detalhe });
        };

        if (fonte.tipo === "nf_substituta" || fonte.tipo === "nf_transferencia") {
          try {
            const rastreiosNf = await lerRastreiosNf(blingId, getBling);
            if (rastreiosNf.length === 0) {
              registrarResultado("sem_etiqueta", null, "NF sem volume logístico com código de rastreio");
              continue;
            }
            for (const rastreio of rastreiosNf) {
              const codigo = acharCodigoSro(rastreio.codigo);
              if (!codigo) {
                registrarResultado("sem_codigo", null, "objeto logístico sem código SRO");
                continue;
              }
              if (codigoHistorico(codigo, historicosPorPedido.get(pedidoId))) {
                registrarResultado("historico_ignorado", codigo, "código do envio anterior; registro e anotação não repetidos");
                continue;
              }
              const { error: errRpc } = await supabase.rpc("fn_registrar_rastreio_pedido", {
                p_pedido_id: pedidoId,
                p_codigo_rastreio: codigo,
                p_servico: rastreio.servico,
                p_origem: "bling_etiqueta",
              });
              if (errRpc) throw new Error(`fn_registrar_rastreio_pedido: ${errRpc.message}`);
              registrarResultado("registrado", codigo, rastreio.servico);
              break;
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.error(`[bling-rastreio-sync] erro NF pedido ${pedidoId} (NF ${blingId}): ${msg}`);
            registrarResultado("erro", null, msg.slice(0, 300));
          }
          continue;
        }

        let pdfUrl: string | null = null;
        try {
          const resp = await getBling(caminhoEtiquetaVenda(blingId));
          pdfUrl = urlPdfDaEtiqueta(resp);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (msg.includes("Bling 404")) {
            registrarResultado("sem_etiqueta", null, null);
            continue;
          }
          console.error(`[bling-rastreio-sync] erro Bling pedido ${pedidoId} (${fonte.tipo} ${blingId}): ${msg}`);
          registrarResultado("erro", null, msg.slice(0, 300));
          continue;
        }

        if (!pdfUrl) {
          registrarResultado("sem_etiqueta", null, "resposta sem link de PDF");
          continue;
        }

        try {
          const pdfResp = await fetch(pdfUrl);
          if (!pdfResp.ok) throw new Error(`download do PDF falhou (${pdfResp.status})`);
          const bytes = new Uint8Array(await pdfResp.arrayBuffer());
          const extraido = await extractText(bytes, { mergePages: true });
          const texto = Array.isArray(extraido?.text)
            ? extraido.text.join("\n")
            : String(extraido?.text ?? "");

          const codigo = acharCodigoSro(texto);
          if (!codigo) {
            console.warn(`[bling-rastreio-sync] etiqueta sem codigo SRO: pedido ${pedidoId} (${fonte.tipo} ${blingId})`);
            registrarResultado("sem_codigo", null, null);
            continue;
          }
          if (codigoHistorico(codigo, historicosPorPedido.get(pedidoId))) {
            registrarResultado("historico_ignorado", codigo, "código do envio anterior; registro e anotação não repetidos");
            continue;
          }

          const servico = detectarServico(texto);
          const { error: errRpc } = await supabase.rpc("fn_registrar_rastreio_pedido", {
            p_pedido_id: pedidoId,
            p_codigo_rastreio: codigo,
            p_servico: servico,
            p_origem: "bling_etiqueta",
          });
          if (errRpc) throw new Error(`fn_registrar_rastreio_pedido: ${errRpc.message}`);

          registrarResultado("registrado", codigo, servico);
          break; // achou — nao precisa tentar as outras remessas do pedido
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error(`[bling-rastreio-sync] erro PDF/RPC pedido ${pedidoId} (${fonte.tipo} ${blingId}): ${msg}`);
          registrarResultado("erro", null, msg.slice(0, 300));
        }
      }
    }

    const resumo = {
      ok: true,
      candidatos: pedidoIds.length,
      candidatos_nf_transferencia,
      ja_resolvidos: jaResolvidos.size,
      fora_da_janela,
      pulado_mesa_sp,
      pulados_tiktok,
      processados: pendentes.length,
      registrados: resultados.filter((r) => r.resultado === "registrado").length,
      sem_etiqueta: resultados.filter((r) => r.resultado === "sem_etiqueta").length,
      sem_codigo: resultados.filter((r) => r.resultado === "sem_codigo").length,
      historicos_ignorados: resultados.filter((r) => r.resultado === "historico_ignorado").length,
      erros: resultados.filter((r) => r.resultado === "erro").length,
      resultados,
    };
    console.log("[bling-rastreio-sync] resumo:", JSON.stringify({ ...resumo, resultados: undefined }));
    return new Response(JSON.stringify(resumo), { status: 200, headers: jsonHeaders });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[bling-rastreio-sync] FAIL:", msg);
    return new Response(JSON.stringify({ erro: msg }), { status: 500, headers: jsonHeaders });
  }
});
