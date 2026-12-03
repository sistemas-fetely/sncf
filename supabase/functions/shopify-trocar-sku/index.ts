// Troca o SKU da variante Shopify do SKU interno antigo para o codigo_externo (= cod_cadastro).
// Alvos: sncf_produtos com codigo_externo = cod_cadastro cujo SKU no espelho shopify_inventory_item
// ainda é o sku interno (<> codigo_externo). Só toca o SKU do inventoryItem (nada de título/preço/estoque).
// Auth: cron (x-cron-secret) ou sessão com acao.produto_corrigir_externo. dry_run é o default.
// Log em shopify_sku_troca_log (resumo + itens). Fail-loud por item, sem parar o lote.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { makeShopifyAdmin } from "../_shared/shopify/admin-client.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));
const THROTTLE_MS = 400;
const BUDGET_MS = 110_000;

const Q_VAR = `query($q: String!) { productVariants(first: 10, query: $q) { nodes { id sku inventoryItem { id sku } product { id } } } }`;
const M_VAR = `mutation($p: ID!, $v: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $p, variants: $v) { productVariants { id sku } userErrors { field message } }
}`;
const Q_LER = `query($id: ID!) { productVariant(id: $id) { id sku } }`;
const idNum = (gid: unknown) => { const l = String(gid ?? "").split("/").pop() ?? ""; return /^\d+$/.test(l) ? l : null; };
const aspas = (s: string) => `sku:"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

type Item = { sku: string; de: string; para: string; variante: string | null; resultado: string; mensagem: string | null };

// deno-lint-ignore no-explicit-any
async function todas(q: () => any): Promise<any[]> {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await q().range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const t0 = Date.now();
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ ok: false, erro: "Configuração da função ausente." }, 500);
  const sb = createClient(url, key);
  const negado = await gateCronOuSessao(req, sb, corsHeaders);
  if (negado) return negado;
  if (!req.headers.get("x-cron-secret")) {
    const p = await exigirAcao(sb, req.headers.get("Authorization"), "acao.produto_corrigir_externo", "trocar o SKU do produto na Shopify");
    if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
  }

  // deno-lint-ignore no-explicit-any
  const corpo: any = await req.json().catch(() => ({}));
  const dryRun = corpo?.dry_run !== false;
  const lim = Number(corpo?.limite);
  const limite = Number.isFinite(lim) && lim > 0 ? Math.floor(lim) : 60;
  if (corpo?.cods !== undefined && !Array.isArray(corpo.cods)) return json({ ok: false, erro: "cods deve ser lista de texto" }, 400);
  const cods: Set<string> | null = Array.isArray(corpo?.cods) ? new Set(corpo.cods.map((c: unknown) => String(c).trim()).filter(Boolean)) : null;

  try {
    const prods = await todas(() => sb.from("sncf_produtos").select("sku, cod_cadastro, codigo_externo").not("cod_cadastro", "is", null).not("sku", "is", null).order("sku"));
    const cache = await todas(() => sb.from("shopify_inventory_item").select("inventory_item_id, sku").order("inventory_item_id"));
    const noCache = new Set(cache.map((c) => String(c.sku ?? "").trim()).filter(Boolean));
    const alvos = prods
      .map((p) => ({ sku: String(p.sku).trim(), para: String(p.codigo_externo ?? "").trim(), cod: String(p.cod_cadastro).trim() }))
      .filter((a) => a.para && a.para === a.cod && a.sku !== a.para && noCache.has(a.sku))
      .filter((a) => !cods || cods.has(a.cod) || cods.has(a.sku));
    const totalAlvos = alvos.length;

    const shop = await makeShopifyAdmin(sb);
    let ultima = 0;
    const ritmo = async () => { const e = THROTTLE_MS - (Date.now() - ultima); if (e > 0) await dorme(e); ultima = Date.now(); };
    // deno-lint-ignore no-explicit-any
    const gql = async (q: string, v: unknown): Promise<any> => {
      await ritmo();
      const r = await shop.gql(q, v);
      if (r.errors?.length) throw new Error(`Shopify GraphQL: ${JSON.stringify(r.errors).slice(0, 400)}`);
      if (r.status >= 400 || !r.data) throw new Error(`Shopify HTTP ${r.status}`);
      return r.data;
    };
    // deno-lint-ignore no-explicit-any
    const buscar = async (s: string): Promise<any[]> => ((await gql(Q_VAR, { q: aspas(s) }))?.productVariants?.nodes ?? []).filter((n: any) => String(n.sku ?? "").trim() === s);
    const atualizarCache = async (invGid: string, sku: string) => {
      const id = idNum(invGid);
      if (!id) throw new Error(`inventoryItem sem id numérico: ${invGid}`);
      const { error } = await sb.from("shopify_inventory_item").update({ sku }).eq("inventory_item_id", id);
      if (error) throw new Error(`cache: ${error.message}`);
    };

    const itens: Item[] = [];
    let processados = 0, alterados = 0, jaCerto = 0, erros = 0, simulados = 0;
    for (const a of alvos.slice(0, limite)) {
      if (Date.now() - t0 > BUDGET_MS) break;
      processados++;
      const it: Item = { sku: a.sku, de: a.sku, para: a.para, variante: null, resultado: "", mensagem: null };
      itens.push(it);
      try {
        const velhas = await buscar(a.sku);
        if (velhas.length === 0) {
          const novas = await buscar(a.para);
          if (novas.length === 1) {
            it.variante = novas[0].id;
            if (!dryRun) await atualizarCache(novas[0].inventoryItem.id, a.para);
            it.resultado = "ja_certo"; jaCerto++; continue;
          }
          throw new Error(novas.length > 1 ? `${novas.length} variantes já com o SKU novo` : "variante não encontrada pelo SKU antigo nem pelo novo");
        }
        if (velhas.length > 1) throw new Error(`${velhas.length} variantes com o SKU antigo — ambíguo`);
        const v = velhas[0];
        it.variante = v.id;
        if ((await buscar(a.para)).length > 0) throw new Error("já existe variante com o SKU novo");
        if (dryRun) { it.resultado = "simulado"; simulados++; continue; }
        const r = await gql(M_VAR, { p: v.product.id, v: [{ id: v.id, inventoryItem: { sku: a.para } }] });
        const ue = r?.productVariantsBulkUpdate?.userErrors ?? [];
        if (ue.length) throw new Error(`userErrors: ${JSON.stringify(ue).slice(0, 400)}`);
        const lido = String((await gql(Q_LER, { id: v.id }))?.productVariant?.sku ?? "").trim();
        if (lido !== a.para) throw new Error(`releitura: SKU na Shopify é "${lido}"`);
        await atualizarCache(v.inventoryItem.id, a.para);
        it.resultado = "alterado"; alterados++;
      } catch (e) {
        erros++; it.resultado = "erro"; it.mensagem = e instanceof Error ? e.message : String(e);
      }
    }

    const resumo = { dry_run: dryRun, total_alvos: totalAlvos, processados, alterados, simulados, ja_certo: jaCerto, erros, restantes: totalAlvos - processados };
    const { error: el } = await sb.from("shopify_sku_troca_log").insert({ dry_run: dryRun, resumo, itens });
    if (el) return json({ ok: false, erro: `log: ${el.message}`, ...resumo, itens }, 500);
    return json({ ok: true, ...resumo, itens });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
