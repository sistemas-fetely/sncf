import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { ensureFreshToken, makeBlingClient } from "../_shared/bling/bling-client.ts";
import { resolverProdutoBling } from "../_shared/bling/resolver-produto.ts";
import { origensFiscaisCadastro } from "../_shared/bling/origem-fiscal.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { CNPJ_MATRIZ, codigoItemBling, gerarTrs, payloadTrs, repararNfDireta, recusaTrs, transporteTi, transporteFisica, transportadorBling, exigeTransportador, modFreteNf, observacaoFisica, type DadosTrs, type Registro } from "./gerar.ts";
import { transmitirTrs } from "./transmitir.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const msg = (e: unknown) => e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ ok: false, erro: "Configuração interna incompleta" }, 500);
  const db = createClient(url, service);
  try {
    const gate = await exigirAcao(db, req.headers.get("Authorization"), "acao.enviar_bling", "gerar NF de transferência");
    if (!gate.ok) return json({ ok: false, erro: gate.erro }, gate.status);
    if (gate.userId) {
      const { data: roles, error } = await db.from("user_roles").select("role").eq("user_id", gate.userId);
      if (error) throw error;
      if (!roles?.some(r => ["super_admin", "admin_rh", "sops"].includes(r.role))) return json({ ok: false, erro: "Sem permissão (sops, admin_rh ou super_admin)" }, 403);
    }
    const parsed = z.object({ pedido_id: z.string().uuid() }).strict().safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ ok: false, erro: "pedido_id deve ser um UUID válido" }, 400);
    const pedidoId = parsed.data.pedido_id;
    const { data: pedido, error: pedErro } = await db.from("pedidos").select("id,id_externo,parceiro_id,natureza_operacao_id,bling_id_destino,transferencia_finalidade_id,origem_centro_id,estagio,frete_tipo,destino_centro_id").eq("id", pedidoId).maybeSingle();
    if (pedErro) throw pedErro;
    if (!pedido) return json({ ok: false, erro: "Pedido não encontrado" }, 404);
    const { data: ti, error: tiErro } = await db.rpc("fn_ti_exige_nf", { p_pedido_id: pedidoId });
    if (tiErro) throw tiErro;
    if (typeof ti !== "boolean") throw new Error("Não foi possível determinar a regra fiscal da transferência.");
    let naturezaId = pedido.natureza_operacao_id;
    let centroCodigo = "XPM-SC";
    let transporte: DadosTrs["transporte"];
    if (ti) {
      const [{ data: finalidade, error: fe }, { data: centro, error: ce }] = await Promise.all([
        db.from("transferencia_finalidade").select("natureza_nf_id").eq("id", pedido.transferencia_finalidade_id).maybeSingle(),
        db.from("centro_distribuicao").select("codigo").eq("id", pedido.origem_centro_id).maybeSingle(),
      ]);
      if (fe || ce) throw fe ?? ce;
      naturezaId = finalidade?.natureza_nf_id;
      if (!centro?.codigo) return json({ ok: false, erro: "CD de origem da TI sem configuração. Nada foi criado." }, 409);
      centroCodigo = centro.codigo;
    }
    // Recusa antes de qualquer escrita, token ou chamada ao Bling.
    if (pedido.bling_id_destino != null) return json({ ok: false, erro: recusaTrs(null, false, pedido.bling_id_destino) }, 409);
    if (!naturezaId) return json({ ok: false, erro: recusaTrs(null, false, null, ti) }, 409);
    const [{ data: nat, error: ne }, { data: dim, error: de }, { data: anterior, error: ae }] = await Promise.all([
      db.from("naturezas_operacao").select("familia_processo,exige_expedicao,bling_natureza_id").eq("id", naturezaId).maybeSingle(),
      db.from("natureza_nf_direta").select("gera_nf_direta,transmite_automatico").eq("natureza_operacao_id", naturezaId).maybeSingle(),
      db.from("trs_nf_direta").select("*").eq("pedido_id", pedidoId).maybeSingle(),
    ]);
    if (ne || de || ae) throw ne ?? de ?? ae;
    const recusa = recusaTrs(nat, dim?.gera_nf_direta === true, pedido.bling_id_destino, ti);
    if (recusa) return json({ ok: false, erro: recusa }, 409);
    let observacao: string | undefined;
    if (!ti && nat?.exige_expedicao === true) {
      // TRS-FISICA-NF-DIRETA (25/11/2026): conferência da XPM é a porta; tudo antes do claim e do Bling.
      if (pedido.estagio !== "pre_faturamento") return json({ ok: false, erro: "TRS física só gera NF em pré-faturamento (a XPM ainda não conferiu a expedição)." }, 409);
      const { data: conf, error: ec } = await db.rpc("fn_pedido_pre_faturamento_checklist", { p_pedido_id: pedidoId });
      if (ec) throw ec;
      // deno-lint-ignore no-explicit-any
      const c: any = conf ?? {};
      if (c.pode_enviar !== true) {
        // deno-lint-ignore no-explicit-any
        const duros = (Array.isArray(c.itens) ? c.itens : []).filter((i: any) => i?.bloqueia === true && i?.ok === false).map((i: any) => String(i?.rotulo ?? i?.codigo ?? "item"));
        return json({ ok: false, erro: `Conferência de pré-faturamento bloqueia a NF: ${duros.join(" · ") || "bloqueio não identificado"}` }, 409);
      }
      const [{ data: pesoReal, error: pre }, { data: transp, error: tre }, { data: frete, error: fre }, { data: centros, error: cde }] = await Promise.all([
        db.rpc("fn_pedido_peso_real", { p_pedido_id: pedidoId }),
        db.rpc("fn_pedido_transportadora_efetiva", { p_pedido_id: pedidoId }),
        pedido.frete_tipo ? db.from("frete_tipos").select("mod_frete_nf").eq("codigo", pedido.frete_tipo).maybeSingle() : Promise.resolve({ data: null, error: null }),
        db.from("centro_distribuicao").select("id,codigo").in("id", [pedido.origem_centro_id, pedido.destino_centro_id].filter(Boolean)),
      ]);
      if (pre || tre || fre || cde) throw pre ?? tre ?? fre ?? cde;
      const pr = Array.isArray(pesoReal) ? pesoReal[0] : pesoReal;
      const tr = Array.isArray(transp) ? transp[0] : transp;
      if (pr?.fonte !== "xpm") return json({ ok: false, erro: "A XPM ainda não informou volumes e peso desta TRS." }, 409);
      try {
        const base = { modFrete: frete?.mod_frete_nf, volumes: pr?.volumes ?? pr?.n_volumes, peso: pr?.peso_kg ?? pr?.peso };
        transporte = transporteFisica({ ...base, modFrete: 9 }); // valida volumes/peso antes de consultar o Bling
        let transportador = null;
        if (exigeTransportador(modFreteNf(base.modFrete))) {
          const { data: bcfg, error: be } = await db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle();
          if (be) throw be;
          if (!bcfg?.access_token) throw new Error("Bling não conectado — não foi possível ler o cadastro da transportadora.");
          const cliente = makeBlingClient(db, bcfg, await ensureFreshToken(db, bcfg));
          transportador = await transportadorBling(path => cliente.get(path), tr?.bling_id);
        }
        transporte = transporteFisica({ ...base, transportador, cnpjEfetivo: tr?.cnpj });
      }
      catch (e) { return json({ ok: false, erro: msg(e) }, 409); }
      const codigoDe = (id: string | null) => centros?.find(c => c.id === id)?.codigo;
      if (pedido.origem_centro_id) {
        const origem = codigoDe(pedido.origem_centro_id);
        if (!origem) return json({ ok: false, erro: "CD de origem da TRS sem configuração. Nada foi criado." }, 409);
        centroCodigo = origem;
      }
      observacao = observacaoFisica(pedido.id_externo, codigoDe(pedido.destino_centro_id) ?? "destino");
    }
    if (ti) {
      const { data: embalagem, error: ee } = await db.from("pedido_eventos").select("metadata").eq("pedido_id", pedidoId).eq("tipo_evento", "mesa_embalado").order("criado_em", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      if (ee) throw ee;
      try { transporte = transporteTi(embalagem?.metadata); }
      catch (e) { return json({ ok: false, erro: msg(e) }, 409); }
    }
    const evento = async (descricao: string) => {
      const { error } = await db.from("pedido_eventos").insert({ pedido_id: pedidoId, tipo_evento: "bling_enviado", descricao, operador_id: gate.userId, automatico: !gate.userId, ator_tipo: gate.userId ? "humano" : "sistema", ator_origem: "trs-fiscal-gerar-nf" });
      if (error) throw error;
    };
    const transmitir = async (registro: Registro) => {
      if (dim?.transmite_automatico !== true) return { ok: true, ...registro, idempotente: true };
      const [{ data: cfg, error: ce }, { data: itens, error: ie }] = await Promise.all([
        db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle(),
        db.from("pedido_itens").select("quantidade,valor_unitario").eq("pedido_id", pedidoId),
      ]);
      if (ce || ie) throw ce ?? ie;
      if (!cfg?.access_token || !nat || !itens?.length) throw new Error("Bling, natureza ou itens indisponíveis para conferir transmissão.");
      const valorEsperado = Math.round(itens.reduce((s, i) => s + Number(i.quantidade) * Number(i.valor_unitario), 0) * 100) / 100;
      let erroEsperado = registro.erro;
      return transmitirTrs({ ...registro, automatico: true, naturezaId: Number(nat.bling_natureza_id), valorEsperado, transporte }, {
        bling: makeBlingClient(db, cfg, await ensureFreshToken(db, cfg)), evento,
        reservar: async marcador => {
          // CAS sobre o erro atual: marcador permanece em rascunho/erro até autorização.
          let q = db.from("trs_nf_direta").update({ erro: marcador, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("bling_nfe_id", registro.bling_nfe_id).eq("status", "rascunho");
          q = registro.erro == null ? q.is("erro", null) : q.eq("erro", registro.erro);
          const { data, error } = await q.select("pedido_id");
          if (error) throw error;
          if (data?.length) erroEsperado = marcador;
          return Boolean(data?.length);
        },
        registrar: async r => {
          let q = db.from("trs_nf_direta").update({ ...r, ...(r.status === "erro" ? { tentativas: Number(anterior?.tentativas ?? 0) + 1 } : {}), atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("bling_nfe_id", registro.bling_nfe_id);
          q = erroEsperado == null ? q.is("erro", null) : q.eq("erro", erroEsperado);
          const { data, error } = await q.select("pedido_id");
          if (error) throw error;
          if (!data?.length) throw new Error("Registro da NF mudou em outra chamada; reserva de envio preservada, atualize antes de continuar.");
          erroEsperado = r.erro;
        },
      });
    };
    // Montagem única dos itens/dados da NF: usada na geração e no reparo do rascunho.
    const prepararDados = async () => {
    const [{ data: itens, error: ie }, { data: parceiro, error: pe }, { data: sc, error: se }, { data: cfg, error: ce }, { data: ref, error: re }] = await Promise.all([
      db.from("pedido_itens").select("sku,descricao,quantidade,valor_unitario").eq("pedido_id", pedidoId).order("ordem"),
      db.from("parceiros_comerciais").select("bling_id,cnpj").eq("id", pedido.parceiro_id).maybeSingle(),
      db.from("expedicao_b2b_cd").select("loja_bling_id").eq("centro_codigo", centroCodigo).maybeSingle(),
      db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle(),
      db.rpc("fn_resolver_pedido_por_ref_bling", { p_ref: pedido.id_externo }),
    ]);
    if (ie || pe || se || ce || re) throw ie ?? pe ?? se ?? ce ?? re;
    if (ref !== pedidoId) throw new Error("Código canônico da TRS não resolve para este pedido; nada foi criado.");
    if (!parceiro?.bling_id || String(parceiro.cnpj).replace(/\D/g, "") !== CNPJ_MATRIZ) throw new Error("Destinatário da TRS não é a matriz Fetely ou não possui contato no Bling.");
    if (!sc?.loja_bling_id || !cfg?.access_token) throw new Error(ti ? "CD de origem sem loja configurada ou Bling não conectado." : "Filial SC sem loja configurada ou Bling não conectado.");
    if (!nat || !itens?.length) throw new Error("Transferência sem natureza ou itens.");
    const { data: produtos, error: origemErro } = await db.from("sncf_produtos").select("sku,origem_fisc,codigo_externo").in("sku", [...new Set(itens.map(i => i.sku))]);
    if (origemErro) throw origemErro;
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
      const dados: DadosTrs = { codigo: pedido.id_externo, naturezaId: Number(nat.bling_natureza_id), lojaId: Number(sc.loja_bling_id), contato: { id: Number(parceiro.bling_id), numeroDocumento: CNPJ_MATRIZ }, itens: resolvidos, ...(observacao ? { transporte, observacao } : {}), ...(ti ? { transporte, observacao: `Remessa para venda fora do estabelecimento ${pedido.id_externo} via SNCF — transmitir no Bling após conferência.` } : {}) };
      payloadTrs(dados);
      return { dados, cfg };
    };
    if (anterior?.bling_nfe_id && anterior.status === "erro") {
      // NF-DIRETA-CODIGO-BLING (02/12/2026): rascunho com erro e NF não autorizada → PUT com itens corrigidos, mesmo número.
      const id = Number(anterior.bling_nfe_id);
      const marcaReparo = `[reparo NF ${id} em andamento]`;
      let q = db.from("trs_nf_direta").update({ erro: marcaReparo, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("bling_nfe_id", id).eq("status", "erro");
      q = anterior.erro == null ? q.is("erro", null) : q.eq("erro", anterior.erro);
      const { data: reservado, error: re } = await q.select("pedido_id");
      if (re) throw re;
      if (!reservado?.length) return json({ ok: false, erro: "Registro da NF mudou em outra chamada — atualize antes de reparar." }, 409);
      let reparo;
      try {
        const { dados, cfg } = await prepararDados();
        reparo = await repararNfDireta(dados, id, { bling: makeBlingClient(db, cfg, await ensureFreshToken(db, cfg)), evento });
      } catch (e) {
        const { error } = await db.from("trs_nf_direta").update({ erro: `Reparo falhou: ${msg(e)}`, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("erro", marcaReparo);
        return json({ ok: false, erro: `${msg(e)}${error ? ` · Falha ao registrar: ${error.message}` : ""}` }, 502);
      }
      if (!reparo.reparada) {
        // Autorizada/impedida: nunca PUT; devolve o erro original e segue como antes.
        const { error } = await db.from("trs_nf_direta").update({ erro: anterior.erro, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("erro", marcaReparo);
        if (error) throw error;
        return json(await transmitir(anterior));
      }
      const registro: Registro = { status: "rascunho", bling_nfe_id: id, numero: reparo.numero, natureza_conferida: true, erro: null };
      const { data: gravado, error: ge } = await db.from("trs_nf_direta").update({ ...registro, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId).eq("erro", marcaReparo).select("pedido_id");
      if (ge) throw ge;
      if (!gravado?.length) throw new Error("NF reparada no Bling, mas o registro mudou em outra chamada — confira antes de transmitir.");
      try { return json({ ...(await transmitir(registro)), reparada: true }); }
      catch (e) { return json({ ok: false, reparada: true, erro: msg(e) }, 502); }
    }
    if (anterior?.bling_nfe_id) return json(await transmitir(anterior));
    if (anterior?.status === "gerando" && Date.now() - Date.parse(anterior.atualizado_em) < 180000) return json({ ok: false, erro: "Geração em andamento — aguarde antes de tentar novamente." }, 409);
    // Compare-and-swap/PK serializam concorrência sem migration; registro velho permite recuperação.
    const tentativas = Number(anterior?.tentativas ?? 0) + 1;
    const lease = new Date().toISOString();
    const claim = anterior
      ? await db.from("trs_nf_direta").update({ status: "gerando", erro: null, atualizado_em: lease }).eq("pedido_id", pedidoId).eq("atualizado_em", anterior.atualizado_em).is("bling_nfe_id", null).select("pedido_id")
      : await db.from("trs_nf_direta").insert({ pedido_id: pedidoId, status: "gerando", atualizado_em: lease }).select("pedido_id");
    if (claim.error || !claim.data?.length) return json({ ok: false, erro: claim.error?.code === "23505" || !claim.error ? "Geração já iniciada por outra chamada — aguarde." : claim.error.message }, 409);
    const registrar = async (r: Registro) => {
      const { error } = await db.from("trs_nf_direta").update({ ...r, tentativas: r.status === "erro" ? tentativas : Number(anterior?.tentativas ?? 0), atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId);
      if (error) throw error;
    };
    try {
      const { dados, cfg } = await prepararDados();
      const bling = makeBlingClient(db, cfg, await ensureFreshToken(db, cfg));
      const rascunho = await gerarTrs(dados, anterior?.status === "erro" || anterior?.status === "gerando", { bling, registrar, evento, criadoEm: anterior?.criado_em ?? lease });
      // Falhas de transmissão nunca passam pelo catch de geração (que limparia a reserva).
      try { return json(dim?.transmite_automatico === true ? await transmitir({ ...rascunho, erro: null }) : rascunho); }
      catch (e) { return json({ ok: false, erro: msg(e) }, 502); }
    } catch (e) {
      // Preparação também registra falha; preservar eventual id já confirmado por gerarTrs.
      const { error } = await db.from("trs_nf_direta").update({ status: "erro", erro: msg(e), tentativas, atualizado_em: new Date().toISOString() }).eq("pedido_id", pedidoId);
      return json({ ok: false, erro: `${msg(e)}${error ? ` · Falha ao registrar: ${error.message}` : ""}` }, 502);
    }
  } catch (e) { return json({ ok: false, erro: msg(e) }, 500); }
});