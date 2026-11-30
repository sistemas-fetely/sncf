// Troca o `codigo` do produto no Bling de cod_cadastro para o SKU completo do SNCF (30/11/2026),
// para o vínculo automático anúncio ML → produto por SKU funcionar. dry_run é o default.
// Alvos (banco, sem hardcode): bling_produtos_cache.sku = cod_cadastro, sncf_produtos.sku ≠ cod_cadastro,
// e nenhum outro card no cache já com sku = SKU completo (esses são pulados).
// PUT do Bling substitui o cadastro inteiro: sempre GET e reenvia { ...atual, codigo }.
// Auth: cron (x-cron-secret = SYNC_CRON_SECRET) ou sessão com acao.produto_corrigir_externo. Log em bling_produto_codigo_troca_log.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { ensureFreshToken, makeBlingClient, BlingHttpError } from "../_shared/bling/bling-client.ts";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));
const THROTTLE_MS = 400; // ≤ 3 req/s
const BUDGET_MS = 110_000;

type Item = { cod_cadastro: string; bling_produto_id: number | null; de: string | null; para: string; resultado: string; mensagem: string | null };

// deno-lint-ignore no-explicit-any
async function todas(q: (de: number) => any): Promise<any[]> {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await q(de).range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const t0 = Date.now();
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const negado = await gateCronOuSessao(req, sb, corsHeaders);
  if (negado) return negado;
  if (!req.headers.get("x-cron-secret")) {
    const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.produto_corrigir_externo", "corrigir o código do produto no Bling");
    if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  }

  // deno-lint-ignore no-explicit-any
  const corpo: any = await req.json().catch(() => ({}));
  const dryRun = corpo?.dry_run !== false;
  const lim = Number(corpo?.limite);
  const limite = Number.isFinite(lim) && lim > 0 ? Math.floor(lim) : 60;
  if (corpo?.cods !== undefined && !Array.isArray(corpo.cods)) return json({ ok: false, erro: "cods deve ser lista de texto" }, 400);
  const cods: string[] | null = Array.isArray(corpo?.cods) ? corpo.cods.map((c: unknown) => String(c).trim()).filter(Boolean) : null;

  try {
    const prods = await todas(() => sb.from("sncf_produtos").select("cod_cadastro, sku").not("cod_cadastro", "is", null).not("sku", "is", null));
    const cache = await todas(() => sb.from("bling_produtos_cache").select("sku, bling_produto_id"));
    const porSku = new Map<string, number[]>();
    for (const c of cache) { if (!c.sku) continue; const k = String(c.sku); porSku.set(k, [...(porSku.get(k) ?? []), Number(c.bling_produto_id)]); }

    const itens: Item[] = [];
    // deno-lint-ignore no-explicit-any
    const alvos: { cod: string; sku: string; id: number }[] = [];
    const filtro = cods ? new Set(cods) : null;
    for (const p of prods.sort((a, b) => String(a.cod_cadastro).localeCompare(String(b.cod_cadastro)))) {
      const cod = String(p.cod_cadastro).trim(), sku = String(p.sku).trim();
      if (!cod || !sku || sku === cod) continue;
      if (filtro && !filtro.has(cod)) continue;
      const ids = porSku.get(cod);
      if (!ids?.length) continue;
      if (porSku.has(sku)) { itens.push({ cod_cadastro: cod, bling_produto_id: ids[0], de: cod, para: sku, resultado: "pulado", mensagem: "ja_existe_produto_com_sku" }); continue; }
      for (const id of ids) alvos.push({ cod, sku, id });
    }
    let pulados = itens.length;
    const totalAlvos = alvos.length;

    const { data: cfg, error: ec } = await sb.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle();
    if (ec || !cfg?.access_token) throw new Error(`Config Bling: ${ec?.message ?? "Bling não conectado"}`);
    // deno-lint-ignore no-explicit-any
    const client = makeBlingClient(sb, cfg as any, await ensureFreshToken(sb, cfg as any));
    let ultima = 0;
    const ritmo = async () => { const e = THROTTLE_MS - (Date.now() - ultima); if (e > 0) await dorme(e); ultima = Date.now(); };
    const atualizarCache = async (id: number, sku: string) => {
      const { error } = await sb.from("bling_produtos_cache").update({ sku, atualizado_em: new Date().toISOString() }).eq("bling_produto_id", id);
      if (error) throw new Error(`cache: ${error.message}`);
    };

    let processados = 0, alterados = 0, jaCerto = 0, erros = 0;
    for (const a of alvos.slice(0, limite)) {
      if (Date.now() - t0 > BUDGET_MS) break;
      processados++;
      const it: Item = { cod_cadastro: a.cod, bling_produto_id: a.id, de: null, para: a.sku, resultado: "", mensagem: null };
      itens.push(it);
      try {
        await ritmo();
        const atual = (await client.get(`/produtos/${a.id}`))?.data;
        if (!atual?.id) throw new Error("GET /produtos retornou vazio");
        const codigo = String(atual.codigo ?? "").trim();
        it.de = codigo;
        if (codigo === a.sku) { await atualizarCache(a.id, a.sku); it.resultado = "ja_certo"; jaCerto++; continue; }
        if (codigo !== a.cod) { it.resultado = "codigo_inesperado"; it.mensagem = `código no Bling: "${codigo}"`; pulados++; continue; }
        if (dryRun) { it.resultado = "simulado"; continue; }
        await ritmo();
        await client.put(`/produtos/${a.id}`, { ...atual, codigo: a.sku });
        await atualizarCache(a.id, a.sku);
        it.resultado = "alterado"; alterados++;
      } catch (e) {
        erros++; it.resultado = "erro";
        it.mensagem = e instanceof BlingHttpError ? `Bling ${e.status}: ${e.corpo.slice(0, 400)}` : (e instanceof Error ? e.message : String(e));
      }
    }

    const restantes = totalAlvos - processados;
    const resumo = { dry_run: dryRun, total_alvos: totalAlvos, processados, alterados, ja_certo: jaCerto, pulados, erros, restantes };
    const { error: el } = await sb.from("bling_produto_codigo_troca_log").insert({ dry_run: dryRun, resumo, itens });
    if (el) return json({ ok: false, erro: `log: ${el.message}`, ...resumo, itens }, 500);
    return json({ ...resumo, itens });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
