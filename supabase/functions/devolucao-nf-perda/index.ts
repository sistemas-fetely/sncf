// DEV-EXTRAVIO (09/12/2026, Flávio): devolução extraviada nos Correios antes de voltar ao CD.
// Um clique faz tudo, em ordem: (1) garante a NF de devolução autorizada (gera/transmite pelo devolucao-gerar-rascunho-nf);
// (2) só então emite e transmite a NF de SAÍDA de baixa por perda (natureza baixa_consumo_interno, CFOP 5.927).
// Dados e travas fiscais vêm de fn_devolucao_dados_nf_perda; transições (com reserva antes de cada POST) de fn_devolucao_nf_perda_registrar.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { BlingHttpError, ensureFreshToken, makeBlingClient } from "../_shared/bling/bling-client.ts";
import { nfDevAutorizada, nfDevImpedida } from "../_shared/devolucao/transmitir-nf-dev.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const msg = (e: unknown) => e instanceof BlingHttpError ? (e.corpo || e.message) : e instanceof Error ? e.message : (e && typeof e === "object" && "message" in e ? String((e as any).message) : String(e));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ ok: false, erro: "Configuração interna incompleta" }, 500);
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ ok: false, erro: "Não autorizado" }, 401);
  const db = createClient(url, service);
  if (auth !== `Bearer ${service}`) {
    const jwt = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: claims, error } = await jwt.auth.getClaims(auth.slice(7));
    const uid = claims?.claims?.sub;
    if (error || !uid) return json({ ok: false, erro: "Não autorizado" }, 401);
    const { data: admin, error: ae } = await db.rpc("fn_eh_admin_devolucao", { p_user: uid });
    if (ae) return json({ ok: false, erro: ae.message }, 500);
    if (!admin) return json({ ok: false, erro: "Só administrador de devoluções" }, 403);
  }
  const parsed = z.object({ devolucao_id: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: "devolucao_id deve ser um UUID válido" }, 400);
  const devId = parsed.data.devolucao_id;

  const ler = async () => {
    const { data, error } = await db.from("devolucao")
      .select("numero,extravio_em,nf_dev_status,nf_dev_bling_id,nf_dev_erro,nf_perda_status,nf_perda_bling_id,nf_perda_numero,nf_perda_erro").eq("id", devId).single();
    if (error) throw error;
    return data as any;
  };
  const registrar = async (status: string, blingId: number | null = null, numero: string | null = null, erro: string | null = null) => {
    const { data, error } = await db.rpc("fn_devolucao_nf_perda_registrar", { p_devolucao_id: devId, p_status: status, p_bling_id: blingId, p_numero: numero, p_erro: erro });
    if (error) throw error;
    return data;
  };
  const chamarNfDev = async (acao: "gerar" | "transmitir" | "verificar") => {
    const r = await fetch(`${url}/functions/v1/devolucao-gerar-rascunho-nf`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${service}` },
      body: JSON.stringify({ devolucao_id: devId, acao }),
    });
    const j: any = await r.json().catch(() => ({}));
    return { acao, http: r.status, ok: r.ok && j?.ok !== false, erro: j?.erro ?? null, transmissao: j?.transmissao ?? null };
  };

  try {
    let d = await ler();
    if (!d.extravio_em) return json({ ok: false, erro: "Devolução sem extravio declarado." }, 409);
    const passos: any[] = [];

    // 1) NF de devolução (entrada) precisa estar autorizada antes de qualquer NF de perda.
    if (d.nf_dev_status !== "autorizada") {
      if (d.nf_dev_status == null) passos.push(await chamarNfDev("gerar"));
      else if (d.nf_dev_status === "rascunho" && !d.nf_dev_erro) {
        const { data: env, error: ee } = await db.from("devolucao_nf_envio").select("envio_em").eq("devolucao_id", devId).maybeSingle();
        if (ee) throw ee;
        passos.push(await chamarNfDev(env?.envio_em ? "verificar" : "transmitir"));
      }
      d = await ler();
      if (d.nf_dev_status !== "autorizada") {
        const erro = passos.find((p) => !p.ok)?.erro ?? d.nf_dev_erro ?? null;
        return json({ ok: !erro, etapa: "nf_devolucao", nf_dev_status: d.nf_dev_status, erro, passos,
          aviso: erro ? undefined : "NF de devolução ainda autorizando — a NF de perda sai sozinha na próxima rodada." });
      }
    }

    if (d.nf_perda_erro) return json({ ok: false, etapa: "nf_perda", erro: `NF de perda com erro — conferir: ${d.nf_perda_erro}` }, 409);
    if (d.nf_perda_status === "autorizada") return json({ ok: true, etapa: "concluida", nf_perda_numero: d.nf_perda_numero, passos });

    const { data: cfg, error: ce } = await db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle();
    if (ce) throw ce;
    if (!cfg?.access_token) throw new Error("Bling não conectado.");
    const bling = makeBlingClient(db, cfg, await ensureFreshToken(db, cfg));

    // 2) Criar a NF de perda (reserva 'gerando' antes do POST; nunca repetir).
    if (d.nf_perda_status === "pendente") {
      const { data: dados, error: de } = await db.rpc("fn_devolucao_dados_nf_perda", { p_devolucao_id: devId });
      if (de) { await registrar("erro", null, null, de.message); return json({ ok: false, etapa: "nf_perda", erro: de.message }, 409); }
      const x = dados as any;
      await registrar("gerando");
      const agora = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date()).replace(",", "");
      const payload = {
        tipo: 1, finalidade: 1, dataOperacao: agora, contato: x.destinatario,
        loja: { id: Number(x.loja_bling_id) }, naturezaOperacao: { id: Number(x.natureza_bling_id) },
        itens: (x.itens as any[]).map((i) => ({ codigo: i.sku, descricao: i.descricao, unidade: i.unidade || "UN", quantidade: i.quantidade, valor: i.valor, tipo: "P", classificacaoFiscal: i.ncm, origem: i.origem })),
        parcelas: [], transporte: { fretePorConta: 9 },
        observacoes: `Baixa de estoque por perda/extravio no transporte da devolução ${x.devolucao_numero} (NF de venda ${x.nf_origem_numero}). Motivo: ${x.motivo}. SNCF.`,
      };
      let resp: any;
      try { resp = await bling.post("/nfe", payload, { retry: false }); }
      catch (pe) {
        const incerto = !(pe instanceof BlingHttpError) || pe.status >= 500 || pe.status === 429;
        const erro = incerto
          ? `Bling não confirmou a criação da NF de perda — confira as NFs de saída pendentes no Bling antes de tentar de novo. (${msg(pe)})`
          : `Bling recusou a NF de perda (${(pe as BlingHttpError).status}): ${msg(pe)}`;
        await registrar("erro", null, null, erro);
        return json({ ok: false, etapa: "nf_perda", erro }, 502);
      }
      const blingId = Number(resp?.data?.id);
      if (!Number.isFinite(blingId)) { const erro = `Bling retornou sucesso sem id: ${JSON.stringify(resp).slice(0, 300)}`; await registrar("erro", null, null, erro); return json({ ok: false, erro }, 502); }
      await registrar("rascunho", blingId, resp?.data?.numero ? String(resp.data.numero) : null);
      d = await ler();
    }

    // 3) Transmitir (reserva 'enviada' antes do POST /enviar; nunca reenviar).
    if (d.nf_perda_status === "rascunho" && d.nf_perda_bling_id) {
      await registrar("enviada");
      try { await bling.post(`/nfe/${d.nf_perda_bling_id}/enviar`, {}, { retry: false }); }
      catch (te) { console.warn(`[devolucao-nf-perda] envio ${devId}: ${msg(te)}`); }
      d = await ler();
    }

    // 4) Verificar autorização.
    if (d.nf_perda_status === "enviada" && d.nf_perda_bling_id) {
      let nf: any = null;
      try { nf = (await bling.get(`/nfe/${d.nf_perda_bling_id}`))?.data; }
      catch (ge) { if (ge instanceof BlingHttpError && ge.status === 404) { const erro = "NF de perda excluída no Bling — conferir."; await registrar("erro", null, null, erro); return json({ ok: false, erro }, 409); } throw ge; }
      if (nf && nfDevAutorizada(nf)) {
        const enc = await registrar("autorizada", null, nf.numero != null ? String(nf.numero) : null);
        return json({ ok: true, etapa: "concluida", nf_perda_numero: nf.numero ?? d.nf_perda_numero, encerramento: enc, passos });
      }
      if (nf && nfDevImpedida(nf)) {
        const erro = nf.mensagemRejeicao ?? nf.motivo ?? `NF de perda impedida no Bling (situação ${nf.situacao}) — conferir com Eva`;
        await registrar("erro", null, null, erro);
        return json({ ok: false, etapa: "nf_perda", erro }, 409);
      }
      return json({ ok: true, etapa: "nf_perda", aviso: "NF de perda transmitida, aguardando SEFAZ.", situacao: nf?.situacao ?? null, passos });
    }
    return json({ ok: true, etapa: "nf_perda", nf_perda_status: d.nf_perda_status, passos });
  } catch (e) {
    console.error(`devolucao-nf-perda ${devId}:`, msg(e));
    try { await registrar("erro", null, null, msg(e)); } catch { /* registro do erro é best-effort; o erro real volta abaixo */ }
    return json({ ok: false, erro: msg(e) }, 502);
  }
});
