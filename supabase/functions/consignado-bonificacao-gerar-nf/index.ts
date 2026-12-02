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
import { centroDasRemessas, type Remessa } from "../_shared/consignado/remessa.ts";
import { recusaLancamento, itensLancamento, dadosBonificacao, cfopBonificacao, type Lancamento } from "./gerar.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const msg = (e: unknown) => e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
const TABELA = "consignado_bonificacao_nf";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ ok: false, erro: "Configuração interna incompleta" }, 500);
  const db = createClient(url, service);
  try {
    const gate = await exigirAcao(db, req.headers.get("Authorization"), "acao.enviar_bling", "emitir NF de bonificação do consignado");
    if (!gate.ok) return json({ ok: false, erro: gate.erro }, gate.status);
    const parsed = z.object({ lancamento_id: z.string().uuid(), simular: z.boolean().optional() }).strict().safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ ok: false, erro: "lancamento_id deve ser um UUID válido" }, 400);
    const { lancamento_id: lancamentoId, simular = false } = parsed.data;

    const { data: lanc, error: le } = await db.from("consignado_acordo_lancamento").select("id,tipo,status,nf_bonificacao_id,itens,nfs_stage_id,acordo_id").eq("id", lancamentoId).maybeSingle();
    if (le) throw le;
    if (!lanc) return json({ ok: false, erro: "Lançamento não encontrado" }, 404);
    const recusa = recusaLancamento(lanc as Lancamento);
    if (recusa) return json({ ok: false, erro: recusa }, 409);
    const itensBase = itensLancamento(lanc.itens);

    const [{ data: acordo, error: ae }, { data: stage, error: se }, { data: cfgNf, error: cfe }, { data: anterior, error: re }, { data: cfg, error: ce }, { data: centros, error: cde }] = await Promise.all([
      db.from("consignado_acordo").select("descricao,parceiro_id").eq("id", lanc.acordo_id).maybeSingle(),
      lanc.nfs_stage_id ? db.from("nfs_stage").select("nf_numero").eq("id", lanc.nfs_stage_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      db.from("consignado_bonificacao_nf_config").select("natureza_operacao_id,gera_nf,transmite_automatico").maybeSingle(),
      db.from(TABELA).select("*").eq("lancamento_id", lancamentoId).maybeSingle(),
      db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle(),
      db.from("centro_distribuicao").select("codigo,cnpj_emitente,uf").in("codigo", ["XPM-SC", "SITE-SP"]),
    ]);
    for (const e of [ae, se, cfe, re, ce, cde]) if (e) throw e;
    if (!acordo) throw new Error("Acordo do lançamento não encontrado.");
    if (cfgNf?.gera_nf !== true) return json({ ok: false, erro: "NF de bonificação do consignado desligada na configuração." }, 409);
    const { data: parceiro, error: pce } = await db.from("parceiros_comerciais").select("bling_id,cnpj,razao_social,uf,tipo_pessoa").eq("id", acordo.parceiro_id).maybeSingle();
    if (pce) throw pce;
    if (!parceiro?.bling_id || !parceiro.cnpj) return json({ ok: false, erro: "Parceiro sem contato no Bling ou sem CNPJ — nada foi criado." }, 409);

    // Emitente = filial da última remessa ao parceiro (mesma regra do acerto).
    const remessas: Remessa[] = [];
    for (let inicio = 0; ; inicio += 500) {
      const { data, error } = await db.from("nfs_emitidas").select("numero,emitente_cnpj,itens_json").eq("parceiro_id", acordo.parceiro_id).eq("tipo", "saida").eq("situacao", "autorizada").order("data_emissao", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).range(inicio, inicio + 499);
      if (error) throw error;
      remessas.push(...(data ?? []));
      if ((data?.length ?? 0) < 500) break;
    }
    const centro = centroDasRemessas(remessas, centros ?? []);
    const canal = parceiro.tipo_pessoa === "PF" ? "B2C" : "B2B";
    const [{ data: cd, error: cde2 }, { data: natCd, error: nce }] = await Promise.all([
      db.from("expedicao_b2b_cd").select("loja_bling_id").eq("centro_codigo", centro).maybeSingle(),
      db.from("naturezas_operacao_cd").select("bling_natureza_id").eq("natureza_operacao_id", cfgNf.natureza_operacao_id).eq("canal", canal).eq("centro_codigo", centro).maybeSingle(),
    ]);
    if (cde2) throw cde2;
    if (nce) throw nce;
    if (!cd?.loja_bling_id) return json({ ok: false, erro: `CD ${centro} sem loja Bling — nada foi criado.` }, 409);
    const naturezaId = Number(natCd?.bling_natureza_id);
    if (!Number.isSafeInteger(naturezaId) || naturezaId <= 0) return json({ ok: false, erro: `Natureza Bonificação sem id do Bling para ${canal} em ${centro} — nada foi criado.` }, 409);
    const cfop = cfopBonificacao(centros?.find(c => c.codigo === centro)?.uf ?? null, parceiro.uf);

    const { data: produtos, error: oe } = await db.from("sncf_produtos").select("sku,origem_fisc,nome_comercial,codigo_externo").in("sku", [...new Set(itensBase.map(i => i.sku))]);
    if (oe) throw oe;
    const origens = origensFiscaisCadastro(itensBase.map(i => i.sku), produtos ?? []);
    const resolvidos: DadosTrs["itens"] = [];
    for (const item of itensBase) {
      const origem = origens.get(item.sku);
      if (origem == null) throw new Error(`SKU(s) sem origem fiscal no cadastro: ${item.sku} — nada foi criado.`);
      const codigo = codigoItemBling(item.sku, produtos ?? []);
      const produto = await resolverProdutoBling(db, item.sku);
      if (!produto.ok || !produto.bling_id) throw new Error(`Produto ${item.sku}: ${produto.motivo ?? "sem vínculo ativo no Bling"}`);
      const nome = produtos?.find(p => p.sku === item.sku)?.nome_comercial ?? item.sku;
      resolvidos.push({ sku: item.sku, codigo, descricao: nome, quantidade: item.quantidade, valor: item.valor, produtoId: Number(produto.bling_id), origem });
    }
    const dados = dadosBonificacao(lanc, { naturezaId, lojaId: Number(cd.loja_bling_id), contato: { id: Number(parceiro.bling_id), numeroDocumento: parceiro.cnpj }, itens: resolvidos }, stage?.nf_numero ?? null, acordo.descricao ?? null);
    payloadTrs(dados); // validação integral antes do claim
    const valorEsperado = dados.valorEsperado;
    if (simular) return json({ ok: true, simulacao: true, centro, cfop, natureza_bling_id: naturezaId, referencia: dados.referencia, observacao: dados.observacao, valor: valorEsperado,
      transmite_automatico: cfgNf.transmite_automatico === true, destinatario: parceiro.razao_social,
      itens: resolvidos.map(i => ({ sku: i.sku, descricao: i.descricao, quantidade: i.quantidade, valor_unitario: i.valor, valor_total: Math.round(i.quantidade * i.valor * 100) / 100 })) });
    if (!cfg?.access_token) return json({ ok: false, erro: "Bling não conectado — nada foi criado." }, 409);

    const bling = makeBlingClient(db, cfg, await ensureFreshToken(db, cfg));
    const evento = async (descricao: string) => console.log(`[consignado-bonificacao-gerar-nf] ${lancamentoId}: ${descricao}`);
    const transmitir = async (registro: Registro) => {
      if (cfgNf.transmite_automatico !== true) return { ok: true, ...registro, idempotente: true };
      let erroEsperado = registro.erro;
      return transmitirTrs({ ...registro, automatico: true, naturezaId, valorEsperado }, {
        bling, evento,
        reservar: async marcador => {
          let q = db.from(TABELA).update({ erro: marcador, atualizado_em: new Date().toISOString() }).eq("lancamento_id", lancamentoId).eq("bling_nfe_id", registro.bling_nfe_id).eq("status", "rascunho");
          q = erroEsperado == null ? q.is("erro", null) : q.eq("erro", erroEsperado);
          const { data, error } = await q.select("lancamento_id");
          if (error) throw error;
          if (data?.length) erroEsperado = marcador;
          return Boolean(data?.length);
        },
        registrar: async r => {
          let q = db.from(TABELA).update({ ...r, atualizado_em: new Date().toISOString() }).eq("lancamento_id", lancamentoId).eq("bling_nfe_id", registro.bling_nfe_id);
          q = erroEsperado == null ? q.is("erro", null) : q.eq("erro", erroEsperado);
          const { data, error } = await q.select("lancamento_id");
          if (error) throw error;
          if (!data?.length) throw new Error("Registro da NF mudou em outra chamada — atualize antes de continuar.");
          erroEsperado = r.erro;
        },
      });
    };
    const vincular = async (blingNfeId: number | null) => {
      if (!blingNfeId) return;
      const { data: nf, error } = await db.from("nfs_emitidas").select("id").eq("bling_id", String(blingNfeId)).maybeSingle();
      if (error) throw error;
      if (nf?.id) { const { error: ue } = await db.from("consignado_acordo_lancamento").update({ nf_bonificacao_id: nf.id }).eq("id", lancamentoId).is("nf_bonificacao_id", null); if (ue) throw ue; }
    };

    if (anterior?.bling_nfe_id) {
      const nf = (await bling.get(`/nfe/${anterior.bling_nfe_id}`))?.data;
      if (!nf || Number(nf.naturezaOperacao?.id) !== naturezaId || !valorConferido(nf.valorNota, valorEsperado)) return json({ ok: false, erro: "Natureza ou valor da NF existente diverge do lançamento — conferir no Bling, sem criar outra NF." }, 409);
      if (Number(nf.loja?.id) !== dados.lojaId || Number(nf.contato?.id) !== dados.contato.id || (String(nf.numeroPedidoLoja ?? "") !== dados.referencia && !String(nf.observacoes ?? "").includes(dados.codigo))) return json({ ok: false, erro: "Loja, destinatário ou referência da NF existente não correspondem ao lançamento — confira no Bling." }, 409);
      let registro: Registro = anterior;
      if (!anterior.natureza_conferida || (["gerando", "erro"].includes(anterior.status) && !anterior.erro?.includes(marcadorEnvio(anterior.bling_nfe_id)))) {
        registro = { status: "rascunho", bling_nfe_id: anterior.bling_nfe_id, numero: String(nf.numero ?? anterior.numero ?? ""), natureza_conferida: true, erro: anterior.erro };
        const { data, error } = await db.from(TABELA).update({ ...registro, atualizado_em: new Date().toISOString() }).eq("lancamento_id", lancamentoId).eq("atualizado_em", anterior.atualizado_em).select("lancamento_id");
        if (error) throw error;
        if (!data?.length) return json({ ok: false, erro: "Outra chamada atualizou a NF — aguarde." }, 409);
      }
      const r = await transmitir(registro);
      await vincular(registro.bling_nfe_id);
      return json(r, r.ok ? 200 : 502);
    }
    if (anterior?.status === "gerando" && Date.now() - Date.parse(anterior.atualizado_em) < 180000) return json({ ok: false, erro: "NF em geração… aguarde antes de tentar novamente." }, 409);
    const lease = new Date().toISOString(), tentativas = Number(anterior?.tentativas ?? 0) + 1;
    const claim = anterior
      ? await db.from(TABELA).update({ status: "gerando", erro: null, atualizado_em: lease }).eq("lancamento_id", lancamentoId).eq("atualizado_em", anterior.atualizado_em).is("bling_nfe_id", null).select("lancamento_id")
      : await db.from(TABELA).insert({ lancamento_id: lancamentoId, referencia: dados.referencia, status: "gerando", atualizado_em: lease }).select("lancamento_id");
    if (claim.error || !claim.data?.length) return json({ ok: false, erro: claim.error?.code === "23505" || !claim.error ? "Geração já iniciada por outra chamada — aguarde." : claim.error.message }, 409);
    let versao = lease;
    const registrar = async (r: Registro) => {
      const novaVersao = new Date().toISOString();
      const { data, error } = await db.from(TABELA).update({ ...r, tentativas: r.status === "erro" ? tentativas : Number(anterior?.tentativas ?? 0), atualizado_em: novaVersao }).eq("lancamento_id", lancamentoId).eq("atualizado_em", versao).select("lancamento_id");
      if (error) throw error;
      if (!data?.length) throw new Error("Reserva da NF mudou em outra chamada — confira no Bling antes de continuar.");
      versao = novaVersao;
    };
    let rascunho;
    try {
      rascunho = await gerarTrs(dados, anterior?.status === "erro" || anterior?.status === "gerando", { bling, registrar, evento, criadoEm: anterior?.criado_em ?? lease });
    } catch (e) {
      return json({ ok: false, erro: msg(e) }, 502);
    }
    const r = await transmitir({ ...rascunho, erro: null });
    await vincular(rascunho.bling_nfe_id);
    return json({ ...r, cfop }, r.ok ? 200 : 502);
  } catch (e) { return json({ ok: false, erro: msg(e) }, 500); }
});
