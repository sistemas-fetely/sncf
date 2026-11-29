// F2 · Gerador da planilha de anúncios do ML (29/11/2026) — primeiro corte: PREÇO e ESTADO.
// Sessão + acao.marketplace.sincronizar (mesma da leitura). Abre o arquivo ORIGINAL da última leitura
// de "Anúncios" (bucket ml-planilhas), altera as células pedidas e mantém só suas linhas, sem renumerar.
// Cada geração fica em ml_planilha_geracao (trilha do que foi pedido ao ML; a leitura seguinte confere).
// Leitura com mais de 3 dias é recusada: o Flávio precisa baixar de novo no ML.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { aplicarAlteracoes, nomeArquivoGerado, valoresStatusDaPlanilha } from "./celulas.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const Body = z.object({
  leitura_id: z.string().uuid(),
  alteracoes: z.array(z.object({ mlb: z.string().regex(/^MLB\d+$/), campo: z.enum(["PRICE", "STATUS"]), valor: z.union([z.string().min(1).max(40), z.number()]) })).min(1).max(5000),
});
const MAX_DIAS = 3;
function b64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.marketplace.sincronizar", "gerar a planilha do Mercado Livre");
  if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const { leitura_id, alteracoes } = parsed.data;
  try {
    const { data: ult, error: eu } = await sb.from("ml_planilha_leitura").select("id,lido_em,arquivo_path,arquivo_nome").eq("tipo", "anuncios").order("lido_em", { ascending: false }).limit(1).maybeSingle();
    if (eu) throw new Error(`ml_planilha_leitura: ${eu.message}`);
    if (!ult) return json({ ok: false, erro: "Nenhuma planilha de Anúncios lida ainda." }, 400);
    if (ult.id !== leitura_id) return json({ ok: false, erro: "Existe uma leitura de Anúncios mais nova — atualize a tela antes de gerar." }, 409);
    if (Date.now() - new Date(ult.lido_em).getTime() > MAX_DIAS * 86400000) return json({ ok: false, erro: "Planilha antiga — baixe de novo no Mercado Livre antes de gerar." }, 409);
    if (!ult.arquivo_path) return json({ ok: false, erro: "Esta leitura não guardou o arquivo original — leia a planilha de novo." }, 409);

    const mlbs = [...new Set(alteracoes.map((a) => a.mlb))];
    const linhas = new Map<string, any>();
    for (let i = 0; i < mlbs.length; i += 300) {
      const { data, error } = await sb.from("ml_anuncio_planilha").select("mlb,leitura_id,linha_planilha,aba_planilha").in("mlb", mlbs.slice(i, i + 300));
      if (error) throw new Error(`ml_anuncio_planilha: ${error.message}`);
      for (const r of data ?? []) linhas.set(r.mlb, r);
    }
    const fora = mlbs.filter((m) => linhas.get(m)?.leitura_id !== leitura_id || linhas.get(m)?.linha_planilha == null);
    if (fora.length) return json({ ok: false, erro: `Anúncios fora da planilha lida: ${fora.slice(0, 20).join(", ")}${fora.length > 20 ? "…" : ""}.` }, 400);

    const { data: arq, error: ed } = await sb.storage.from("ml-planilhas").download(ult.arquivo_path);
    if (ed || !arq) throw new Error(`Arquivo original: ${ed?.message ?? "ausente"}`);
    const orig = new Uint8Array(await arq.arrayBuffer());
    const valoresStatus = alteracoes.some((a) => a.campo === "STATUS") ? valoresStatusDaPlanilha(orig) : new Set<string>();
    let r;
    try { r = aplicarAlteracoes(orig, alteracoes.map((a) => ({ ...a, linha: Number(linhas.get(a.mlb).linha_planilha) })), valoresStatus); }
    catch (e) { return json({ ok: false, erro: (e as Error).message }, 400); }

    const id = crypto.randomUUID();
    const caminho = `geracoes/${leitura_id}/${id}.xlsx`;
    const { error: eup } = await sb.storage.from("ml-planilhas").upload(caminho, r.bytes, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
    if (eup) throw new Error(`Guardar a planilha gerada: ${eup.message}`);
    // alteracoes é o único jsonb existente: manter o array compatível com a conferência posterior.
    const registro = alteracoes.map((a) => ({ mlb: a.mlb, campo: a.campo, valor: a.campo === "PRICE" ? Number(Number(a.valor).toFixed(2)) : String(a.valor), de: r.antes[`${a.mlb}|${a.campo}`] ?? null, status: "pedida", linhas_mantidas: r.linhas_mantidas }));
    const { error: ei } = await sb.from("ml_planilha_geracao").insert({ id, leitura_id, gerado_por: p.userId, alteracoes: registro, arquivo_path: caminho });
    if (ei) throw new Error(`ml_planilha_geracao: ${ei.message}`);
    const nome = nomeArquivoGerado(ult.arquivo_nome ?? "anuncios.xlsx", r.linhas_mantidas.length);
    return json({ ok: true, geracao_id: id, celulas: registro.length, linhas_mantidas: r.linhas_mantidas, arquivo_nome: nome, arquivo_base64: b64(r.bytes) });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
