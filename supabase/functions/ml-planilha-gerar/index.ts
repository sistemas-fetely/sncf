// F2 · Gerador da planilha de anúncios do ML (29/11/2026) — primeiro corte: PREÇO e ESTADO.
// Sessão + acao.marketplace.sincronizar (mesma da leitura). Abre o arquivo ORIGINAL da última leitura
// de "Anúncios" (bucket ml-planilhas), altera as células pedidas e mantém só suas linhas, sem renumerar.
// Cada geração fica em ml_planilha_geracao (trilha do que foi pedido ao ML; a leitura seguinte confere).
// Leitura com mais de 3 dias é recusada: o Flávio precisa baixar de novo no ML.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { aplicarAlteracoes, anunciosDaPlanilha, chavesDaPlanilha, nomeArquivoGerado, valoresRetiradaDaPlanilha, valoresStatusDaPlanilha, type Alteracao } from "./celulas.ts";
import { planejarPadronizacao } from "./padronizacao.ts";
import type { ProdutoDescricao } from "../_shared/ml/descricao.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const Body = z.object({
  leitura_id: z.string().uuid(),
  alteracoes: z.array(z.object({ mlb: z.string().regex(/^MLB\d+$/), campo: z.enum(["PRICE", "STATUS"]), valor: z.union([z.string().min(1).max(40), z.number()]) })).max(5000).default([]),
  // Condições gerais: o servidor calcula DESCRIPTION (catálogo) e LOCAL_PICKUP ("Não aceito") onde difere.
  padronizar: z.object({ descricao: z.boolean().default(false), retirada: z.boolean().default(false) }).optional(),
  simular: z.boolean().default(false),
}).refine((b) => b.alteracoes.length > 0 || !!(b.padronizar?.descricao || b.padronizar?.retirada), { message: "Nenhuma alteração pedida." });
const MAX_DIAS = 3;
function b64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.marketplace.sincronizar", "gerar a planilha do Mercado Livre");
  if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const { leitura_id, padronizar, simular } = parsed.data;
  let alteracoes: (Omit<Alteracao, "linha">)[] = parsed.data.alteracoes;
  try {
    const { data: ult, error: eu } = await sb.from("ml_planilha_leitura").select("id,lido_em,arquivo_path,arquivo_nome").eq("tipo", "anuncios").order("lido_em", { ascending: false }).limit(1).maybeSingle();
    if (eu) throw new Error(`ml_planilha_leitura: ${eu.message}`);
    if (!ult) return json({ ok: false, erro: "Nenhuma planilha de Anúncios lida ainda." }, 400);
    if (ult.id !== leitura_id) return json({ ok: false, erro: "Existe uma leitura de Anúncios mais nova — atualize a tela antes de gerar." }, 409);
    if (Date.now() - new Date(ult.lido_em).getTime() > MAX_DIAS * 86400000) return json({ ok: false, erro: "Planilha antiga — baixe de novo no Mercado Livre antes de gerar." }, 409);
    if (!ult.arquivo_path) return json({ ok: false, erro: "Esta leitura não guardou o arquivo original — leia a planilha de novo." }, 409);

    const { data: arq, error: ed } = await sb.storage.from("ml-planilhas").download(ult.arquivo_path);
    if (ed || !arq) throw new Error(`Arquivo original: ${ed?.message ?? "ausente"}`);
    const orig = new Uint8Array(await arq.arrayBuffer());

    let simulacao: Record<string, unknown> | null = null;
    const linhaDoArquivo = new Map<string, number>();
    if (padronizar?.descricao || padronizar?.retirada) {
      const chaves = chavesDaPlanilha(orig);
      for (const [k, on] of [["DESCRIPTION", padronizar.descricao], ["LOCAL_PICKUP", padronizar.retirada]] as const)
        if (on && !chaves.has(k)) return json({ ok: false, erro: `A planilha lida não tem a coluna ${k} — baixe a planilha de Condições gerais no ML.` }, 400);
      // Linhas e valores atuais vêm do próprio arquivo original (fonte da verdade da posição); SKU ausente → espelho do Bling.
      const doArquivo = anunciosDaPlanilha(orig, ["DESCRIPTION", "LOCAL_PICKUP"]);
      const semSku = doArquivo.filter((l) => !l.sku).map((l) => l.mlb.replace(/^MLB/, ""));
      const espelho = new Map<string, string>();
      for (let i = 0; i < semSku.length; i += 200) {
        const { data, error } = await sb.from("bling_anuncio").select("anuncio_loja_id,sku,id").is("sumiu_em", null).in("anuncio_loja_id", [...semSku.slice(i, i + 200), ...semSku.slice(i, i + 200).map((x) => `MLB${x}`)]).order("id");
        if (error) throw new Error(`bling_anuncio: ${error.message}`);
        for (const r of data ?? []) if (r.sku) espelho.set(String(r.anuncio_loja_id).replace(/^MLB/, ""), r.sku);
      }
      const lidas = doArquivo.map((l) => ({ ...l, sku: l.sku ?? espelho.get(l.mlb.replace(/^MLB/, "")) ?? null }));
      const skus = [...new Set(lidas.map((l) => l.sku).filter((s): s is string => !!s))];
      const produtos = new Map<string, ProdutoDescricao>();
      for (let i = 0; i < skus.length; i += 200) {
        const { data, error } = await sb.from("sncf_produtos").select("sku,descricao_produto,descricao_tecnica,nome_comercial,colecao,linha,cor,qtd_kit,tamanho_numero").in("sku", skus.slice(i, i + 200));
        if (error) throw new Error(`sncf_produtos: ${error.message}`);
        for (const r of data ?? []) produtos.set(r.sku, r);
      }
      const linhasAn = lidas.map((l) => ({ mlb: l.mlb, linha: l.linha, sku: l.sku }));
      const atuais = new Map(lidas.map((l) => [l.mlb, l.valores]));
      for (const l of linhasAn) linhaDoArquivo.set(l.mlb, l.linha);
      const plano = planejarPadronizacao(linhasAn, produtos, atuais, { descricao: padronizar.descricao, retirada: padronizar.retirada });
      const comEmoji = plano.exemplos.find((e) => /\p{Extended_Pictographic}/u.test(e.original));
      const comSeta = plano.exemplos.find((e) => /[\u2192\u2190\u2194\u21D2]/.test(e.original) && e !== comEmoji);
      simulacao = { contagem: plano.contagem, exemplos: [comEmoji, comSeta].filter(Boolean) };
      const pedidas = new Set(alteracoes.map((a) => `${a.mlb}|${a.campo}`));
      alteracoes = [...alteracoes, ...plano.alteracoes.filter((a) => !pedidas.has(`${a.mlb}|${a.campo}`)).map(({ linha: _l, ...a }) => a)];
    }
    if (simular) return json({ ok: true, simulacao, celulas: alteracoes.length, anuncios: new Set(alteracoes.map((a) => a.mlb)).size });
    if (!alteracoes.length) return json({ ok: false, erro: "Nada a alterar: a planilha já está com a descrição e a retirada esperadas.", simulacao }, 400);

    const mlbs = [...new Set(alteracoes.filter((a) => !linhaDoArquivo.has(a.mlb)).map((a) => a.mlb))];
    const linhas = new Map<string, any>();
    for (let i = 0; i < mlbs.length; i += 300) {
      const { data, error } = await sb.from("ml_anuncio_planilha").select("mlb,leitura_id,linha_planilha,aba_planilha").in("mlb", mlbs.slice(i, i + 300));
      if (error) throw new Error(`ml_anuncio_planilha: ${error.message}`);
      for (const r of data ?? []) linhas.set(r.mlb, r);
    }
    const fora = mlbs.filter((m) => linhas.get(m)?.leitura_id !== leitura_id || linhas.get(m)?.linha_planilha == null);
    if (fora.length) return json({ ok: false, erro: `Anúncios fora da planilha lida: ${fora.slice(0, 20).join(", ")}${fora.length > 20 ? "…" : ""}.` }, 400);

    const valoresStatus = alteracoes.some((a) => a.campo === "STATUS") ? valoresStatusDaPlanilha(orig) : new Set<string>();
    let r;
    const valoresRetirada = alteracoes.some((a) => a.campo === "LOCAL_PICKUP") ? valoresRetiradaDaPlanilha(orig) : new Set<string>();
    try { r = aplicarAlteracoes(orig, alteracoes.map((a) => ({ ...a, linha: linhaDoArquivo.get(a.mlb) ?? Number(linhas.get(a.mlb).linha_planilha) })), valoresStatus, valoresRetirada); }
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
    return json({ ok: true, simulacao, geracao_id: id, celulas: registro.length, linhas_mantidas: r.linhas_mantidas, arquivo_nome: nome, arquivo_base64: b64(r.bytes) });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
