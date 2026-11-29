// F0 · Lê as planilhas "Modifique seus anúncios" do ML (Anúncios e Fichas técnicas) — 29/11/2026.
// Sessão + acao.marketplace.sincronizar. Body: multipart (campo "arquivo") ou JSON { arquivo_base64, arquivo_nome }.
// Grava só ml_planilha_leitura / ml_anuncio_planilha / ml_ficha_planilha (upsert por MLB).
// F2 (29/11/2026): guarda o arquivo original em ml-planilhas/leituras/{leitura_id}/ (base do gerador)
// e, na leitura de Anúncios, confere as gerações pendentes (ml_planilha_geracao).
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import * as XLSX from "npm:xlsx@0.18.5";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { detectarTipo, lerAnuncios, lerFichas, colunasAusentes, resolverSkuAusente, type Abas } from "./parser.ts";
import { conferirAlteracoes } from "./conferencia.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function todos(sb: any, tabela: string, col: string, filtro?: (q: any) => any) {
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    let q = sb.from(tabela).select(col).order(col.split(",")[0]).range(de, de + 999);
    if (filtro) q = filtro(q);
    const { data, error } = await q;
    if (error) throw new Error(`${tabela}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
const igual = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.marketplace.sincronizar", "ler a planilha do Mercado Livre");
  if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  try {
    let bytes: Uint8Array, nome: string | null = null;
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const f = (await req.formData()).get("arquivo");
      if (!(f instanceof File)) return json({ ok: false, erro: 'Campo "arquivo" ausente.' }, 400);
      bytes = new Uint8Array(await f.arrayBuffer()); nome = f.name;
    } else {
      const b: any = await req.json().catch(() => null);
      if (typeof b?.arquivo_base64 !== "string" || !b.arquivo_base64) return json({ ok: false, erro: "Envie arquivo_base64 ou multipart." }, 400);
      bytes = Uint8Array.from(atob(b.arquivo_base64), (c) => c.charCodeAt(0)); nome = typeof b.arquivo_nome === "string" ? b.arquivo_nome.slice(0, 255) : null;
    }
    if (bytes.length > 30 * 1024 * 1024) return json({ ok: false, erro: "Arquivo acima de 30 MB." }, 400);
    const wb = XLSX.read(bytes, { type: "array" });
    const abas: Abas = {};
    for (const n of wb.SheetNames) abas[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) as unknown[][];
    let tipo: "anuncios" | "fichas";
    let linhas: any[];
    try { tipo = detectarTipo(abas); linhas = tipo === "anuncios" ? lerAnuncios(abas) : lerFichas(abas); }
    catch (e) { return json({ ok: false, erro: (e as Error).message }, 400); }

    const tabela = tipo === "anuncios" ? "ml_anuncio_planilha" : "ml_ficha_planilha";
    const atuais = new Map<string, any>();
    for (const r of await todos(sb, tabela, "*")) atuais.set(r.mlb, r);
    const espelho = await todos(sb, "bling_anuncio", "anuncio_loja_id,sku,sumiu_em,id");
    const bling = new Set(espelho.filter((r) => r.sumiu_em == null).map((r) => String(r.anuncio_loja_id)));
    const skuPorMlb = new Map<string, string | null>();
    // Havendo mais de um registro do mesmo MLB, o id mais recente com SKU prevalece.
    for (const r of espelho.sort((a, b) => a.id - b.id)) if (r.sku) skuPorMlb.set(String(r.anuncio_loja_id), r.sku);
    const ausentes = colunasAusentes(abas, tipo);
    linhas = resolverSkuAusente(linhas, ausentes, skuPorMlb);
    const avisos = Object.entries(ausentes).map(([aba, colunas]) => `Aba "${aba}": colunas ausentes nesta planilha: ${colunas.join(", ")}.`);
    let novos = 0, alterados = 0;
    for (const l of linhas) {
      const a = atuais.get(l.mlb);
      if (!a) novos++; else if (Object.keys(l).some((k) => !igual(l[k], a[k]))) alterados++;
    }
    const semSku = linhas.filter((l) => !l.sku).map((l) => l.mlb);
    const foraBling = linhas.filter((l) => !bling.has(l.mlb)).map((l) => l.mlb);
    const resumo = { lidos: linhas.length, novos, alterados, sem_sku: semSku.length, fora_do_bling: foraBling.length, mlbs_fora_do_bling: foraBling.slice(0, 200), mlbs_sem_sku: semSku.slice(0, 200), abas: wb.SheetNames, colunas_ausentes: ausentes, avisos };
    const { data: leit, error: el } = await sb.from("ml_planilha_leitura").insert({ tipo, arquivo_nome: nome, lido_por: p.userId, total_linhas: linhas.length, resumo }).select("id,lido_em").single();
    if (el) throw new Error(`ml_planilha_leitura: ${el.message}`);
    const caminho = `leituras/${leit.id}/${(nome ?? "planilha.xlsx").replace(/[^\w.\-]+/g, "_")}`;
    const { error: eup } = await sb.storage.from("ml-planilhas").upload(caminho, bytes, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
    if (eup) throw new Error(`Guardar o arquivo original: ${eup.message}`);
    const { error: ep } = await sb.from("ml_planilha_leitura").update({ arquivo_path: caminho }).eq("id", leit.id);
    if (ep) throw new Error(`ml_planilha_leitura.arquivo_path: ${ep.message}`);
    const agora = new Date().toISOString();
    for (let i = 0; i < linhas.length; i += 300) {
      const { error } = await sb.from(tabela).upsert(linhas.slice(i, i + 300).map((l) => ({ ...l, leitura_id: leit.id, atualizado_em: agora })), { onConflict: "mlb" });
      if (error) throw new Error(`${tabela}: ${error.message}`);
    }
    let conferidas = 0;
    if (tipo === "anuncios") {
      const { data: gs, error: eg } = await sb.from("ml_planilha_geracao").select("id,alteracoes").is("conferida_leitura_id", null).neq("leitura_id", leit.id);
      if (eg) throw new Error(`ml_planilha_geracao: ${eg.message}`);
      const lidas = new Map(linhas.map((l: any) => [l.mlb, { mlb: l.mlb, preco: l.preco, estado: l.estado }]));
      for (const g of gs ?? []) {
        const { error } = await sb.from("ml_planilha_geracao").update({ alteracoes: conferirAlteracoes(g.alteracoes as any, lidas), conferida_leitura_id: leit.id, conferida_em: new Date().toISOString() }).eq("id", g.id);
        if (error) throw new Error(`ml_planilha_geracao (conferência): ${error.message}`);
        conferidas++;
      }
    }
    return json({ ok: true, tipo, leitura_id: leit.id, geracoes_conferidas: conferidas, lido_em: leit.lido_em, ...resumo });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
