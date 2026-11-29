// F1 · Ação em anúncio do Mercado Livre pelo Bling (29/11/2026) — preço, pausar, publicar.
// Sessão + acao.produto_corrigir_externo. dry_run padrão TRUE: só GET, devolve o corpo que seria enviado.
// Credenciais Bling só via integracoes_config (ensureFreshToken), nunca Deno.env. Log em integracoes_sync_log (tipo bling_anuncio_acao).
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { BLING_BASE, blingHeaders, ensureFreshToken, refreshAccessToken } from "../_shared/bling/bling-client.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { montarCorpoPut } from "./montador.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const Body = z.object({
  acao: z.enum(["preco", "pausar", "publicar"]), anuncio_id: z.coerce.number().int().positive(),
  preco: z.number().positive().optional(), preco_promocional: z.number().min(0).optional(), dry_run: z.boolean().default(true), omitir_imagens: z.boolean().default(false),
}).refine((b) => b.acao !== "preco" || b.preco != null || b.preco_promocional != null, { message: "acao preco exige preco ou preco_promocional" });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const t0 = Date.now();
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.produto_corrigir_externo", "alterar anúncio no Mercado Livre");
  if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const b = parsed.data;
  const log = async (status: string, detalhes: unknown) => {
    const { error } = await sb.from("integracoes_sync_log").insert({ sistema: "bling", tipo: "bling_anuncio_acao", status, iniciado_por: p.userId, duracao_ms: Date.now() - t0, registros_atualizados: status === "sucesso" && !b.dry_run ? 1 : 0, detalhes: JSON.stringify(detalhes).slice(0, 500000) });
    if (error) console.error("log", error.message);
  };
  let antesG: unknown = null;
  try {
    const { data: lojas, error: el } = await sb.from("marketplace_loja_bling").select("loja_bling_id").eq("marketplace_codigo", "ML").eq("ativo", true);
    if (el) throw new Error(`marketplace_loja_bling: ${el.message}`);
    if (lojas?.length !== 1) throw new Error(`Esperava 1 loja Mercado Livre ativa, achei ${lojas?.length ?? 0}.`);
    const idLoja = Number(lojas[0].loja_bling_id), tipoIntegracao = "MercadoLivre";
    const q = `idLoja=${idLoja}&tipoIntegracao=${tipoIntegracao}`;
    const { data: cfg, error: ec } = await sb.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle();
    if (ec || !cfg) throw new Error(`Config Bling: ${ec?.message ?? "ausente"}`);
    let token = await ensureFreshToken(sb, cfg as any);
    async function chamar(metodo: string, path: string, corpo?: unknown) {
      for (let t = 0; t < 2; t++) {
        const r = await fetch(`${BLING_BASE}${path}`, { method: metodo, headers: blingHeaders(token, corpo ? { "Content-Type": "application/json" } : undefined), body: corpo ? JSON.stringify(corpo) : undefined });
        if (r.status === 401 && t === 0) { token = await refreshAccessToken(sb, { ...(cfg as any), access_token: token }); continue; }
        const txt = await r.text(); let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = txt; }
        if (!r.ok) throw new Error(`Bling ${r.status} em ${metodo} ${path}: ${JSON.stringify(j).slice(0, 1500)}`);
        return j;
      }
      throw new Error(`Bling 401 persistente em ${path}`);
    }
    const antes = (await chamar("GET", `/anuncios/${b.anuncio_id}?${q}`))?.data;
    if (!antes) throw new Error("GET do anúncio veio vazio.");
    antesG = antes;
    let saida: any;
    if (b.acao === "preco") {
      const m = montarCorpoPut(antes, { idLoja, tipoIntegracao }, { preco: b.preco, preco_promocional: b.preco_promocional });
      if (b.omitir_imagens) { delete m.corpo.imagens; m.avisos.push("imagens omitidas do PUT (omitir_imagens=true)."); }
      if (b.dry_run) saida = { antes, corpo_que_seria_enviado: m.corpo, campos_do_get_sem_lugar_no_put: m.semLugar, campos_do_put_que_o_get_nao_traz: m.putSemGet, avisos: m.avisos };
      else {
        const resposta = await chamar("PUT", `/anuncios/${b.anuncio_id}`, m.corpo);
        const depois = (await chamar("GET", `/anuncios/${b.anuncio_id}?${q}`))?.data;
        const { error } = await sb.from("bling_anuncio").update({ preco: depois?.preco?.valor ?? null, preco_promocional: depois?.preco?.promocional ?? null, payload: depois, atualizado_em: new Date().toISOString() }).eq("id", b.anuncio_id);
        if (error) throw new Error(`bling_anuncio: ${error.message}`);
        saida = { antes, corpo_enviado: m.corpo, resposta, depois, avisos: m.avisos };
      }
    } else if (b.dry_run) saida = { antes, seria: `POST /anuncios/${b.anuncio_id}/${b.acao}?${q}` };
    else {
      const resposta = await chamar("POST", `/anuncios/${b.anuncio_id}/${b.acao}?${q}`);
      const depois = (await chamar("GET", `/anuncios/${b.anuncio_id}?${q}`))?.data;
      saida = { antes, resposta, depois };
    }
    await log("sucesso", { ...b, idLoja, antes: saida.antes, corpo_enviado: saida.corpo_enviado, resposta: saida.resposta, depois_completo: saida.depois, ...(b.dry_run ? { semLugar: saida.campos_do_get_sem_lugar_no_put } : { depois: saida.depois?.preco ?? saida.depois?.status }) });
    return json({ ok: true, acao: b.acao, dry_run: b.dry_run, ...saida });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await log("erro", { ...b, erro: msg, antes: antesG });
    return json({ ok: false, erro: msg }, 500);
  }
});
