import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { XLSX, colsCatalogo, COLS_CODIGOS, montarAba, type Row } from "./modelo.ts";
import { ABA_CODIGOS } from "../_shared/catalogo-planilha/nascimento.ts";

const json = (b: unknown, status: number) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const negado = await gateCronOuSessao(req, sb, corsHeaders); if (negado) return negado;
    const a = await exigirAcao(sb, req.headers.get("Authorization"), "acao.produto_importar_planilha_cadastro", "gerar planilha v2");
    if (!a.ok) return json({ ok: false, erro: a.erro }, a.status);
    const linhas: Row[] = [];
    for (let de = 0; ; de += 1000) {
      const q = await sb.from("vw_catalogo_planilha_v2").select("*").order("cod_cadastro").range(de, de + 999);
      if (q.error) throw q.error;
      linhas.push(...(q.data as Row[]));
      if (q.data.length < 1000) break;
    }
    const lojasQ = await sb.from("loja_dim").select("slug,nome,slug_planilha").eq("ativo", true).order("ordem");
    if (lojasQ.error) throw lojasQ.error;
    const porCod = new Map<string, Record<string, string>>();
    for (let de = 0; ; de += 1000) {
      const q = await sb.from("produto_loja").select("cod_cadastro,loja,vende").order("cod_cadastro").order("loja").range(de, de + 999);
      if (q.error) throw q.error;
      for (const x of q.data ?? []) { const m = porCod.get(x.cod_cadastro) ?? {}; m[x.loja] = x.vende ? "Sim" : "Não"; porCod.set(x.cod_cadastro, m); }
      if (q.data.length < 1000) break;
    }
    for (const l of linhas) l._lojas = porCod.get(String(l.cod_cadastro)) ?? {};
    // Campos do bloco Meli vêm direto de sncf_produtos (a view da v2 não os expõe).
    const meli = new Map<string, Row>();
    for (let de = 0; ; de += 1000) {
      const q = await sb.from("sncf_produtos").select("cod_cadastro,nome_comercial_ml,agrupamento_meli,descricao_tecnica,cor_shopee").order("cod_cadastro").range(de, de + 999);
      if (q.error) throw q.error;
      for (const x of q.data ?? []) meli.set(String(x.cod_cadastro), x as Row);
      if ((q.data?.length ?? 0) < 1000) break;
    }
    for (const l of linhas) Object.assign(l, { nome_comercial_ml: null, agrupamento_meli: null, descricao_tecnica: null, cor_shopee: null, ...meli.get(String(l.cod_cadastro)), cod_cadastro: l.cod_cadastro });
    const codigos: Row[] = [];
    for (let de = 0; ; de += 1000) {
      const q = await sb.from("vw_catalogo_planilha_v2_codigos").select("*").order("banco_ean", { nullsFirst: false }).order("ean").range(de, de + 999);
      if (q.error) throw q.error;
      codigos.push(...(q.data as Row[]));
      if (q.data.length < 1000) break;
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, montarAba(colsCatalogo(lojasQ.data ?? []), linhas), "Catálogo");
    XLSX.utils.book_append_sheet(wb, montarAba(COLS_CODIGOS, codigos), ABA_CODIGOS);
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    return new Response(bytes, { headers: { ...corsHeaders, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="catalogo_fetely_completo_v2.xlsx"' } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
    return json({ ok: false, erro: msg }, 500);
  }
});
