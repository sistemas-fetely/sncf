// shopify-desfazer-agrupamento — caminho de volta de um agrupamento PUBLICADO.
// dry_run (default) lê o pai ao vivo para a confirmação. Rodada real: cria 1 produto solto por SKU
// (núcleo em desfazer.ts) → só com todos ok arquiva o pai (nunca deleta) → espelhos + encerra no SNCF
// (fn_agrupamento_encerrar_desfeito) → reenvia o saldo pelo sincronizar-estoque-shopify.
// Falha no meio: pai intacto, resposta lista o que foi criado; rodar de novo reaproveita os soltos.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { makeShopifyAdmin } from "../_shared/shopify/admin-client.ts";
import { mapaCodigoExterno } from "../_shared/produto-codigo.ts";
import { executarDesfazer, lerPai, type Membro, type ModoSoltos } from "./desfazer.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const ACAO = "acao.cadastrar_produto_shopify";
// deno-lint-ignore no-explicit-any
type Linha = any;
const num = (gid: unknown) => String(gid ?? "").split("/").pop() ?? "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const t0 = Date.now();
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const auth = req.headers.get("Authorization");
  if (!auth) return json(401, { ok: false, erro: "Não autorizado: token ausente." });
  const { data: u, error: uErr } = await supabase.auth.getUser(auth.replace("Bearer ", ""));
  if (uErr || !u?.user) return json(401, { ok: false, erro: "Não autorizado: sessão inválida." });
  const userId = u.user.id;
  const { data: temAcao } = await supabase.rpc("usuario_tem_acao", { p_slug: ACAO, p_user_id: userId });
  let permitido = !!temAcao;
  if (!permitido) { const { data: s } = await supabase.rpc("has_role", { _user_id: userId, _role: "super_admin" }); permitido = !!s; }
  if (!permitido) return json(403, { ok: false, erro: `Sem permissão (${ACAO}).` });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json(400, { ok: false, erro: "Corpo JSON inválido." }); }
  const id = String(body.agrupamento_id ?? "").trim();
  const dry_run = body.dry_run !== false;
  const modo = (body.modo ?? "rascunho") as ModoSoltos;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json(400, { ok: false, erro: "agrupamento_id inválido." });
  if (modo !== "rascunho" && modo !== "ativo") return json(400, { ok: false, erro: "modo deve ser 'rascunho' ou 'ativo'." });

  const log = (status: string, criados: number, erros: number, detalhes: unknown) => supabase.from("integracoes_sync_log").insert({
    sistema: "shopify", tipo: "desfazer_agrupamento", status, registros_criados: criados, registros_erro: erros,
    iniciado_por: userId, duracao_ms: Date.now() - t0, detalhes: JSON.stringify(detalhes),
  });

  try {
    const { data: ag, error: aErr } = await supabase.from("produto_agrupamento")
      .select("id, sistema, titulo, status, id_externo, encerrado_motivo").eq("id", id).maybeSingle();
    if (aErr) throw new Error(`leitura do agrupamento falhou: ${aErr.message}`);
    if (!ag) return json(404, { ok: false, erro: "Agrupamento não encontrado." });
    if (ag.status === "encerrado" && ag.encerrado_motivo === "desfeito") return json(200, { ok: true, ja_desfeito: true });
    if (ag.sistema !== "Shopify" || ag.status !== "publicado" || !ag.id_externo) return json(400, { ok: false, erro: `Só agrupamento Shopify publicado pode ser desfeito (está "${ag.status}").` });

    const { data: mem, error: mErr } = await supabase.from("produto_agrupamento_sku").select("sku").eq("agrupamento_id", id).eq("vigente", true);
    if (mErr) throw new Error(`leitura dos SKUs falhou: ${mErr.message}`);
    const skus = (mem ?? []).map((m: Linha) => String(m.sku));
    if (!skus.length) throw new Error("Agrupamento sem SKUs vigentes.");
    const { data: cad, error: cErr } = await supabase.from("sncf_produtos").select("sku, cod_cadastro, nome_comercial").in("sku", skus);
    if (cErr) throw new Error(`leitura do cadastro falhou: ${cErr.message}`);
    const cadSku = new Map((cad ?? []).map((c: Linha) => [String(c.sku), c]));
    const cods = (cad ?? []).map((c: Linha) => c.cod_cadastro).filter(Boolean);
    const { data: mid, error: mdErr } = cods.length ? await supabase.from("produto_midia").select("cod_cadastro, url_fonte, principal, ordem")
      .eq("ativo", true).eq("tipo", "foto").eq("vinculo", "variante").in("cod_cadastro", cods).order("principal", { ascending: false }).order("ordem") : { data: [], error: null };
    if (mdErr) throw new Error(`leitura das fotos falhou: ${mdErr.message}`);
    const codigos = await mapaCodigoExterno(supabase, skus);
    const membros: Membro[] = skus.map((s) => {
      const c = cadSku.get(s);
      if (!c?.nome_comercial) throw new Error(`SKU ${s} sem nome comercial no SNCF.`);
      return { sku: s, sku_shopify: codigos.get(s) ?? s, titulo: String(c.nome_comercial).trim(),
        fotos_sncf: (mid ?? []).filter((m: Linha) => m.cod_cadastro === c.cod_cadastro && m.url_fonte).map((m: Linha) => String(m.url_fonte)) };
    });

    const shop = await makeShopifyAdmin(supabase);
    if (dry_run) {
      const pai = await lerPai(shop.gql, ag.id_externo);
      return json(200, { ok: true, dry_run: true, pai: { id: pai.id, titulo: pai.title, status: pai.status,
        canais: (pai.resourcePublications?.nodes ?? []).filter((n: Linha) => n.isPublished).length }, skus: membros.length });
    }
    const { data: locs, error: lErr } = await supabase.from("shopify_location").select("location_id").not("centro_id", "is", null).eq("ativo_shopify", true);
    if (lErr) throw new Error(`leitura de shopify_location falhou: ${lErr.message}`);
    const locais = (locs ?? []).map((x: Linha) => String(x.location_id));

    const r = await executarDesfazer(shop.gql, { pai_id: ag.id_externo, membros, modo, locais });
    const criados = r.soltos.filter((s) => !s.reaproveitado).length;
    if (!r.ok) {
      await log("erro", criados, r.faltam.length || 1, { agrupamento_id: id, ...r });
      return json(200, { ...r, soltos: r.soltos.map(({ produto: _p, ...s }) => s), erro: `${r.erro} — o produto-pai NÃO foi arquivado. Rode de novo para completar.` });
    }

    // ---- espelhos SNCF ----
    const avisos: string[] = [];
    const agora = new Date().toISOString();
    const linhasProd = r.soltos.map((s) => ({
      shopify_id: num(s.product_id), admin_graphql_api_id: s.product_id, title: s.produto?.title ?? null, handle: s.produto?.handle ?? null,
      status: String(s.status).toLowerCase(), vendor: s.produto?.vendor ?? null, product_type: s.produto?.productType ?? null,
      template_suffix: s.produto?.templateSuffix ?? null, tags: s.produto?.tags ?? null, updated_at: agora,
      variants: [{ id: Number(num(s.variant_id)), sku: s.sku_shopify, inventory_item_id: Number(num(s.inventory_item_id)), price: s.produto?.variants?.nodes?.[0]?.price ?? null, barcode: s.produto?.variants?.nodes?.[0]?.barcode ?? null }],
      variant_gids: [s.variant_id],
    })).map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== null)));
    const e1 = await supabase.from("shopify_produtos").upsert(linhasProd, { onConflict: "shopify_id" });
    if (e1.error) avisos.push(`espelho shopify_produtos: ${e1.error.message}`);
    const e2 = await supabase.from("shopify_produtos").update({ status: "archived", updated_at: agora }).eq("shopify_id", num(ag.id_externo));
    if (e2.error) avisos.push(`espelho do pai: ${e2.error.message}`);
    const e3 = await supabase.from("shopify_inventory_item").upsert(r.soltos.map((s) => ({ inventory_item_id: num(s.inventory_item_id), sku: s.sku_shopify, tracked: true, lido_em: agora })), { onConflict: "inventory_item_id" });
    if (e3.error) avisos.push(`espelho shopify_inventory_item: ${e3.error.message}`);
    const est = r.soltos.filter((s) => !s.reaproveitado).flatMap((s) => locais.map((loc) => ({ inventory_item_id: num(s.inventory_item_id), location_id: loc, available: 0, updated_at: agora })));
    if (est.length) { const e4 = await supabase.from("shopify_estoque").upsert(est, { onConflict: "inventory_item_id,location_id", ignoreDuplicates: true }); if (e4.error) avisos.push(`espelho de estoque: ${e4.error.message}`); }

    const { error: encErr } = await supabase.rpc("fn_agrupamento_encerrar_desfeito", { p_id: id, p_user: userId });
    if (encErr) throw new Error(`soltos criados e pai arquivado, mas o agrupamento não foi encerrado no SNCF: ${encErr.message}. Rode de novo.`);

    // ---- reenvia saldo para os inventory_items novos ----
    const sync = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/sincronizar-estoque-shopify`, {
      method: "POST", headers: { Authorization: auth, "Content-Type": "application/json", apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
      body: JSON.stringify({ dry_run: false, skus }),
    }).catch((e) => ({ ok: false, text: async () => String(e) }) as Response);
    if (!sync.ok) avisos.push(`reenvio do estoque falhou (o sync agendado completa): ${(await sync.text()).slice(0, 300)}`);

    const status = avisos.length ? "parcial" : "sucesso";
    const soltos = r.soltos.map(({ produto: _p, ...s }) => s);
    await log(status, criados, avisos.length, { agrupamento_id: id, modo, soltos, avisos });
    return json(200, { ok: true, status, soltos, avisos, pai_arquivado: true });
  } catch (e) {
    const msg = (e as Error).message;
    if (!dry_run) await log("erro", 0, 1, { agrupamento_id: id, erro: msg });
    return json(500, { ok: false, erro: msg });
  }
});
