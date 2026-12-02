import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { ensureFreshToken, makeBlingClient } from "../_shared/bling/bling-client.ts";
import { resolverProdutoBling } from "../_shared/bling/resolver-produto.ts";
import { codigoItemBling } from "../_shared/nf-direta/gerar.ts";
import { origensFiscaisCadastro } from "../_shared/bling/origem-fiscal.ts";
import { gerarTrs, payloadTrs, type Registro, type DadosTrs } from "../_shared/nf-direta/gerar.ts";
import { transmitirTrs, valorConferido, marcadorEnvio } from "../_shared/nf-direta/transmitir.ts";
import { recusaAcerto, centroDasRemessas, dadosAcerto, alertaValorAcerto, type Acerto, type Remessa } from "./gerar.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const msg = (e: unknown) => e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ ok: false, erro: "Configuração interna incompleta" }, 500);
  const db = createClient(url, service);
  try {
    const gate = await exigirAcao(db, req.headers.get("Authorization"), "acao.enviar_bling", "emitir NF de venda do acerto");
    if (!gate.ok) return json({ ok: false, erro: gate.erro }, gate.status);
    if (gate.userId) {
      const { data: roles, error } = await db.from("user_roles").select("role").eq("user_id", gate.userId);
      if (error) throw error;
      if (!roles?.some(r => ["super_admin", "admin_rh", "sops"].includes(r.role))) return json({ ok: false, erro: "Sem permissão (sops, admin_rh ou super_admin)" }, 403);
    }
    const parsed = z.object({ acerto_id: z.string().uuid() }).strict().safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ ok: false, erro: "acerto_id deve ser um UUID válido" }, 400);
    const { data: raw, error: ae } = await db.from("consignado_acerto").select("id,numero,competencia,status,consignado_modelo,pedido_sintetico_id,nf_id,valor_total,parceiro_id").eq("id", parsed.data.acerto_id).maybeSingle();
    if (ae) throw ae;
    if (!raw) return json({ ok: false, erro: "Acerto não encontrado" }, 404);
    const acerto = { ...raw, valor_total: Number(raw.valor_total) } as Acerto;
    let nfNumero: string | null = null;
    if (acerto.nf_id) {
      const { data, error } = await db.from("nfs_emitidas").select("numero").eq("id", acerto.nf_id).maybeSingle();
      if (error) throw error;
      nfNumero = data?.numero ?? null;
    }
    const recusa = recusaAcerto(acerto, nfNumero);
    if (recusa) return json({ ok: false, erro: recusa }, 409);
    const pedidoId = acerto.pedido_sintetico_id;
    if (!pedidoId) throw new Error("Acerto sem pedido sintético.");
    const { data: pedido, error: pe } = await db.from("pedidos").select("id,id_externo,parceiro_id,natureza_operacao_id,bling_id_destino").eq("id", pedidoId).maybeSingle();
    if (pe) throw pe;
    if (!pedido || pedido.parceiro_id !== acerto.parceiro_id || pedido.id_externo !== acerto.numero || pedido.bling_id_destino != null) return json({ ok: false, erro: "Pedido sintético não corresponde ao acerto ou já foi enviado como pedido ao Bling." }, 409);
    if (!pedido.natureza_operacao_id) return json({ ok: false, erro: "Pedido sintético sem natureza de operação." }, 409);
    const [{ data: nat, error: ne }, { data: dim, error: de }, { data: anterior, error: re }, { data: parceiro, error: pce }, { data: itens, error: ie }, { data: cfg, error: ce }, { data: centros, error: cde }] = await Promise.all([
      db.from("naturezas_operacao").select("bling_natureza_id").eq("id", pedido.natureza_operacao_id).maybeSingle(),
      db.from("natureza_nf_direta").select("gera_nf_direta,transmite_automatico").eq("natureza_operacao_id", pedido.natureza_operacao_id).maybeSingle(),
      db.from("trs_nf_direta").select("*").eq("pedido_id", pedidoId).maybeSingle(),
      db.from("parceiros_comerciais").select("bling_id,cnpj,razao_social").eq("id", acerto.parceiro_id).maybeSingle(),
      db.from("pedido_itens").select("sku,descricao,quantidade,valor_unitario").eq("pedido_id", pedidoId).order("ordem"),
      db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle(),
      db.from("centro_distribuicao").select("codigo,cnpj_emitente").in("codigo", ["XPM-SC", "SITE-SP"]),
    ]);
    for (const e of [ne, de, re, pce, ie, ce, cde]) if (e) throw e;
    if (dim?.gera_nf_direta !== true) return json({ ok: false, erro: "Natureza não habilitada para gerar NF direta." }, 409);
    const naturezaId = Number(nat?.bling_natureza_id);
    if (!Number.isSafeInteger(naturezaId) || naturezaId <= 0) return json({ ok: false, erro: "Natureza sem id fiscal no Bling — nada foi criado." }, 409);
    if (!parceiro?.bling_id || !parceiro.cnpj || !cfg?.access_token || !itens?.length) return json({ ok: false, erro: "Parceiro sem contato/CNPJ, Bling não conectado ou pedido sem itens — nada foi criado." }, 409);
    // Leitura completa e ordenada: a última remessa define a filial, todas compõem as referências.
    const remessas: Remessa[] = [];
    for (let inicio = 0; ; inicio += 500) {
      const { data, error } = await db.from("nfs_emitidas").select("numero,emitente_cnpj,itens_json").eq("parceiro_id", acerto.parceiro_id).eq("tipo", "saida").eq("situacao", "autorizada").order("data_emissao", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(inicio, inicio + 499);
      if (error) throw error;
      remessas.push(...(data ?? []));
      if ((data?.length ?? 0) < 500) break;
    }
    const centro = centroDasRemessas(remessas, centros ?? []);
    const { data: cd, error: cde2 } = await db.from("expedicao_b2b_cd").select("loja_bling_id").eq("centro_codigo", centro).maybeSingle();
    if (cde2) throw cde2;
    if (!cd?.loja_bling_id) return json({ ok: false, erro: `CD ${centro} sem loja Bling — nada foi criado.` }, 409);
    const { data: produtos, error: oe } = await db.from("sncf_produtos").select("sku,origem_fisc,codigo_externo").in("sku", [...new Set(itens.map(i => i.sku))]);
    if (oe) throw oe;
    const origens = origensFiscaisCadastro(itens.map(i => i.sku), produtos ?? []);
    const resolvidos: DadosTrs["itens"] = [];
    for (const item of itens) {
      const origem = origens.get(item.sku);
      if (origem == null) throw new Error(`SKU(s) sem origem fiscal no cadastro: ${item.sku} — nada foi criado.`);
      const codigo = codigoItemBling(item.sku, produtos ?? []);
      const produto = await resolverProdutoBling(db, item.sku);
      if (!produto.ok || !produto.bling_id) throw new Error(`Produto ${item.sku}: ${produto.motivo ?? "sem vínculo ativo no Bling"}`);
      resolvidos.push({ sku: item.sku, codigo, descricao: item.descricao ?? item.sku, quantidade: Number(item.quantidade), valor: Number(item.valor_unitario), produtoId: Number(produto.bling_id), origem });
    }
    const dados = dadosAcerto(acerto, { naturezaId, lojaId: Number(cd.loja_bling_id), contato: { id: Number(parceiro.bling_id), numeroDocumento: parceiro.cnpj }, itens: resolvidos }, remessas);
    payloadTrs(dados); // Validação integral antes do claim e de qualquer POST de NF.
    const valorEsperado = dados.valorEsperado;
    if (valorEsperado == null) throw new Error("Total NF-e por linha não calculado.");
    const bling = makeBlingClient(db, cfg, await ensureFreshToken(db, cfg));
    const evento = async (descricao: string) => {
      const { error } = await db.from("pedido_eventos").insert({ pedido_id: pedidoId, tipo_evento: "bling_enviado", descricao, operador_id: gate.userId, automatico: !gate.userId, ator_tipo: gate.userId ? "humano" : "sistema", ator_origem: "acerto-consignado-gerar-nf", metadata: { acerto_id: acerto.id, acerto_numero: acerto.numero } });
      if (error) throw error;
    };
    const alerta = alertaValorAcerto(acerto, valorEsperado);
    if (alerta) await evento(alerta);
    const transmitir = async (registro: Registro) => {
      if (dim.transmite_automatico !== true) return { ok: true, ...registro, idempotente: true };
      let erroEsperado = registro.erro;
      return transmitirTrs({ ...registro, automatico: true, naturezaId, valorEsperado }, {
        bling, evento,
        reservar: async marcador => {
          let q = db.from("trs_nf_direta").update({ erro: marcador, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("bling_nfe_id", registro.bling_nfe_id).eq("status", "rascunho");
          q = erroEsperado == null ? q.is("erro", null) : q.eq("erro", erroEsperado);
          const { data, error } = await q.select("pedido_id");
          if (error) throw error;
          if (data?.length) erroEsperado = marcador;
          return Boolean(data?.length);
        },
        registrar: async r => {
          let q = db.from("trs_nf_direta").update({ ...r, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("bling_nfe_id", registro.bling_nfe_id);
          q = erroEsperado == null ? q.is("erro", null) : q.eq("erro", erroEsperado);
          const { data, error } = await q.select("pedido_id");
          if (error) throw error;
          if (!data?.length) throw new Error("Registro da NF mudou em outra chamada — atualize antes de continuar.");
          erroEsperado = r.erro;
        },
      });
    };
    if (anterior?.bling_nfe_id) {
      const nf = (await bling.get(`/nfe/${anterior.bling_nfe_id}`))?.data;
      if (!nf || Number(nf.naturezaOperacao?.id) !== naturezaId || !valorConferido(nf.valorNota, valorEsperado)) return json({ ok: false, erro: "Natureza ou valor da NF existente diverge do total NF-e por linha do pedido sintético — conferir no Bling, sem criar nem transmitir outra NF." }, 409);
      if (Number(nf.loja?.id) !== dados.lojaId || Number(nf.contato?.id) !== dados.contato.id || String(nf.contato?.numeroDocumento ?? "").replace(/\D/g, "") !== dados.contato.numeroDocumento || (String(nf.numeroPedidoLoja ?? "") !== dados.referencia && !String(nf.observacoes ?? "").includes(acerto.numero))) return json({ ok: false, erro: "Loja, destinatário ou referência da NF existente não correspondem ao acerto — confira no Bling, sem criar nem transmitir outra NF." }, 409);
      let registro: Registro = anterior;
      if (!anterior.natureza_conferida || (["gerando", "erro"].includes(anterior.status) && !anterior.erro?.includes(marcadorEnvio(anterior.bling_nfe_id)))) {
        registro = { status: "rascunho", bling_nfe_id: anterior.bling_nfe_id, numero: String(nf.numero ?? anterior.numero ?? ""), natureza_conferida: true, erro: anterior.erro };
        const { data, error } = await db.from("trs_nf_direta").update({ ...registro, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("atualizado_em", anterior.atualizado_em).select("pedido_id");
        if (error) throw error;
        if (!data?.length) return json({ ok: false, erro: "Outra chamada atualizou a NF — aguarde." }, 409);
      }
      const r = await transmitir(registro);
      return json(r, r.ok ? 200 : 502);
    }
    if (anterior?.status === "gerando" && Date.now() - Date.parse(anterior.atualizado_em) < 180000) return json({ ok: false, erro: "NF em geração… aguarde antes de tentar novamente." }, 409);
    const lease = new Date().toISOString(), tentativas = Number(anterior?.tentativas ?? 0) + 1;
    const claim = anterior
      ? await db.from("trs_nf_direta").update({ status: "gerando", erro: null, atualizado_em: lease }).eq("pedido_id", pedidoId).eq("atualizado_em", anterior.atualizado_em).is("bling_nfe_id", null).select("pedido_id")
      : await db.from("trs_nf_direta").insert({ pedido_id: pedidoId, status: "gerando", atualizado_em: lease }).select("pedido_id");
    if (claim.error || !claim.data?.length) return json({ ok: false, erro: claim.error?.code === "23505" || !claim.error ? "Geração já iniciada por outra chamada — aguarde." : claim.error.message }, 409);
    let versao = lease;
    const registrar = async (r: Registro) => {
      const novaVersao = new Date().toISOString();
      const { data, error } = await db.from("trs_nf_direta").update({ ...r, tentativas: r.status === "erro" ? tentativas : Number(anterior?.tentativas ?? 0), atualizado_em: novaVersao }).eq("pedido_id", pedidoId).eq("atualizado_em", versao).select("pedido_id");
      if (error) throw error;
      if (!data?.length) throw new Error("Reserva da NF mudou em outra chamada — confira no Bling antes de continuar.");
      versao = novaVersao;
    };
    let rascunho;
    try {
      rascunho = await gerarTrs(dados, anterior?.status === "erro" || anterior?.status === "gerando", { bling, registrar, evento, criadoEm: anterior?.criado_em ?? lease });
    } catch (e) {
      await evento(`Falha na geração da NF de venda do acerto ${acerto.numero}: ${msg(e)}`);
      return json({ ok: false, erro: msg(e) }, 502);
    }
    // O catch da geração nunca apaga a reserva durável de transmissão.
    const r = await transmitir({ ...rascunho, erro: null });
    return json(r, r.ok ? 200 : 502);
  } catch (e) { return json({ ok: false, erro: msg(e) }, 500); }
});