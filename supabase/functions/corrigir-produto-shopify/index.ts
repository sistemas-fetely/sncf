// corrigir-produto-shopify — CORRIGIR NO SHOPIFY PELA MATRIZ (28/09/2026).
// Mapa: sncf_documentacao slug `mapa-corrigir-shopify-conciliacao-v1`. Irmã de corrigir-produto-bling.
// SISTEMA SUGERE / HUMANO DECIDE: dry_run é o default; só grava com dry_run explicitamente false.
// Campos = os da regra shopify_cadastro_difere: preço, EAN, SKU do anúncio, peso, marca. Título fora.
// Grade por célula (28/11/2026): campos restringe de_para e os dois planos; sem campos preserva o legado.
// Nunca cria anúncio. FAIL-LOUD por SKU + integracoes_sync_log.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders as cors } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.25.76";
import { CAMPOS_SHOPIFY, campoPermitido, planejarCamposShopify, mesclarVarianteEspelho } from "./campos.ts";
import { makeShopifyAdmin } from "../_shared/shopify/admin-client.ts";
import { mapaCodigoExterno, exigirCodigoExterno } from "../_shared/produto-codigo.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const TETO = 50;
const ACAO = "acao.produto_corrigir_externo";
const Body = z.object({ skus: z.array(z.string().trim().min(1).max(255)).min(1).max(TETO), dry_run: z.boolean().optional(), campos: z.array(z.enum(CAMPOS_SHOPIFY)).optional() });

// deno-lint-ignore no-explicit-any
type Linha = any;
type DePara = { campo: string; shopify: unknown; novo: unknown };
type Resultado = { sku: string; status: string; produto?: string; de_para?: DePara[]; erro?: string };

const Q_VAR = `query($q: String!) {
  productVariants(first: 5, query: $q) {
    nodes {
      id sku barcode price
      inventoryItem { id measurement { weight { unit value } } }
      product { id title vendor marca: metafield(namespace: "custom", key: "marca") { value } }
    }
  }
}`;
const M_VAR = `mutation($p: ID!, $v: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $p, variants: $v) { productVariants { id sku } userErrors { field message } }
}`;
const M_PROD = `mutation($input: ProductUpdateInput!) {
  productUpdate(product: $input) { product { id vendor } userErrors { field message } }
}`;

const txt = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const soDig = (v: unknown) => txt(v).replace(/\D/g, "");
const semZero = (v: unknown) => soDig(v).replace(/^0+/, "");
// Mesmo formato do pull (shopify-catalogo-pull): id numérico do GID como TEXTO ("123").
const idNumerico = (gid: unknown): string | null => {
  if (!gid) return null;
  const last = String(gid).split("/").pop() ?? "";
  return /^\d+$/.test(last) ? last : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const t0 = Date.now();
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ ok: false, erro: "Configuração ausente." }, 500);
  const supabase = createClient(url, key);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ ok: false, erro: "Não autorizado" }, 401);
  const { data: u, error: uErr } = await supabase.auth.getUser(auth.replace("Bearer ", ""));
  if (uErr || !u?.user) return json({ ok: false, erro: "Não autorizado" }, 401);
  const userId = u.user.id;
  const { data: pode } = await supabase.rpc("usuario_tem_acao", { p_slug: ACAO, p_user_id: userId });
  if (!pode) return json({ ok: false, erro: `Sem permissão para esta ação (${ACAO}).` }, 403);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const body = parsed.data;
  const skus = [...new Set(body.skus)];
  const dryRun = body.dry_run !== false;

  const resultados: Resultado[] = [];
  try {
    const { data: fichas, error: fErr } = await supabase
      .from("sncf_produtos").select("sku, preco_varejo, ean, peso_g, marca").in("sku", skus);
    if (fErr) return json({ ok: false, erro: `sncf_produtos: ${fErr.message}` }, 500);
    const porSku = new Map<string, Linha>((fichas ?? []).map((f: Linha) => [f.sku, f]));

    const shop = await makeShopifyAdmin(supabase);

    // Plano por SKU; marca é por produto (1x por produto na chamada).
    const planoVariantes = new Map<string, Linha[]>(); // productId -> inputs de variante
    const planoProduto = new Map<string, { vendor?: string; marca?: string }>();
    const skusPorProduto = new Map<string, string[]>();
    // Peso gravado no Shopify → espelho shopify_variante_peso (lido pela Conciliação).
    const pesoPlanejado = new Map<string, { produtoId: string; invId: string; peso_g: number }>();
    const espelhos = new Map<string, { sku: string; atual: Linha; input: Record<string, unknown>; peso: number | null; invId: string | null; vendor: string }[]>();

    const codigosPorSku = await mapaCodigoExterno(supabase, skus);
    for (const sku of skus) {
      const f = porSku.get(sku);
      if (!f) { resultados.push({ sku, status: "sem_ficha_sncf" }); continue; }
      let codigo_externo: string;
      try { codigo_externo = exigirCodigoExterno(sku, codigosPorSku.get(sku)); }
      catch (e) { resultados.push({ sku, status: "erro", erro: (e as Error).message }); continue; }

      const termos = [`sku:"${codigo_externo.replace(/"/g, '\\"')}"`];
      const ean = soDig(f.ean);
      if (ean) { termos.push(`barcode:${ean}`); if (semZero(ean) !== ean) termos.push(`barcode:${semZero(ean)}`); }
      const q = await shop.gql<Linha>(Q_VAR, { q: termos.join(" OR ") });
      if (q.status !== 200 || q.errors) {
        resultados.push({ sku, status: "erro", erro: `consulta: ${JSON.stringify(q.errors ?? q.body).slice(0, 300)}` });
        continue;
      }
      const nodes: Linha[] = q.data?.productVariants?.nodes ?? [];
      const v = nodes.find((n) => txt(n.sku).toUpperCase() === codigo_externo.toUpperCase())
        ?? nodes.find((n) => ean && semZero(n.barcode) === semZero(ean));
      if (!v) { resultados.push({ sku, status: "sem_anuncio" }); continue; }

      const produtoId: string = v.product.id;
      const { de_para, inputVar, produto, peso_g, peso_loja } = planejarCamposShopify(f, v, codigo_externo, body.campos);
      if (produto.vendor || produto.marca) planoProduto.set(produtoId, { ...(planoProduto.get(produtoId) ?? {}), ...produto });
      const invId = idNumerico(v.inventoryItem?.id);
      if (invId && peso_g !== undefined) pesoPlanejado.set(sku, { produtoId, invId, peso_g });
      if (!dryRun && body.campos !== undefined) {
        const es = espelhos.get(produtoId) ?? [];
        es.push({ sku, atual: v, input: inputVar, peso: peso_g ?? peso_loja, invId, vendor: produto.vendor ?? v.product.vendor });
        espelhos.set(produtoId, es);
      }

      if (de_para.length === 0) { resultados.push({ sku, status: "sem_mudanca", produto: v.product.title }); continue; }
      if (Object.keys(inputVar).length > 1) {
        const lista = planoVariantes.get(produtoId) ?? [];
        lista.push(inputVar);
        planoVariantes.set(produtoId, lista);
      }
      skusPorProduto.set(produtoId, [...(skusPorProduto.get(produtoId) ?? []), sku]);
      resultados.push({ sku, status: dryRun ? "dry_run" : "pendente", produto: v.product.title, de_para });
    }

    if (!dryRun) {
      const marcarErro = (produtoId: string, msg: string) => {
        for (const s of skusPorProduto.get(produtoId) ?? []) {
          const r = resultados.find((x) => x.sku === s);
          if (r && r.status === "pendente") { r.status = "erro"; r.erro = msg; }
        }
      };
      const varianteOk = new Set<string>();
      for (const [produtoId, inputs] of planoVariantes) {
        const r = await shop.gql<Linha>(M_VAR, { p: produtoId, v: inputs });
        const ue = r.data?.productVariantsBulkUpdate?.userErrors ?? [];
        if (r.status !== 200 || r.errors || ue.length > 0) marcarErro(produtoId, `variantes: ${JSON.stringify(r.errors ?? ue).slice(0, 400)}`);
        else varianteOk.add(produtoId);
      }
      // Espelho do peso: gravar em shopify_variante_peso o peso que acabou de ir ao Shopify,
      // senão a Conciliação mantém a linha na fila até o pull diário. Falha aqui não desfaz
      // nada no Shopify — vira aviso na linha (mesmo padrão da corrigir-produto-bling).
      for (const [sku, p] of pesoPlanejado) {
        if (!varianteOk.has(p.produtoId)) continue;
        const { error: espErr } = await supabase
          .from("shopify_variante_peso")
          .upsert({ inventory_item_id: p.invId, peso_g: p.peso_g, lido_em: new Date().toISOString() }, { onConflict: "inventory_item_id" });
        if (espErr) {
          const r = resultados.find((x) => x.sku === sku);
          if (r) r.de_para = [...(r.de_para ?? []), { campo: "espelho", shopify: null, novo: `espelho do peso não atualizado: ${espErr.message}` }];
        }
      }
      for (const [produtoId, p] of planoProduto) {
        const input: Linha = { id: produtoId };
        if (p.vendor) input.vendor = p.vendor;
        if (p.marca) input.metafields = [{ namespace: "custom", key: "marca", type: "single_line_text_field", value: p.marca }];
        const r = await shop.gql<Linha>(M_PROD, { input });
        const ue = r.data?.productUpdate?.userErrors ?? [];
        if (r.status !== 200 || r.errors || ue.length > 0) marcarErro(produtoId, `produto: ${JSON.stringify(r.errors ?? ue).slice(0, 400)}`);
      }
      for (const r of resultados) if (r.status === "pendente") r.status = "corrigido";

      // Grade: reflita só campos selecionados e confirmados, inclusive quando a
      // leitura ao vivo já os encontrou iguais. Sem isto Preço/EAN/SKU reapareciam
      // até o pull diário. CAS preserva um pull concorrente; falha fica explícita.
      if (body.campos !== undefined) {
        const camposSelecionados = body.campos;
        for (const [produtoId, es] of espelhos) {
          const confirmados = es.filter(e => resultados.some(r => r.sku === e.sku && ['corrigido', 'sem_mudanca'].includes(r.status)));
          if (!confirmados.length) continue;
          try {
            const id = idNumerico(produtoId);
            if (!id) throw new Error('ID do produto Shopify inválido para espelhar.');
            const atual = await supabase.from('shopify_produtos').select('variants,updated_at').eq('shopify_id', id).single();
            if (atual.error) throw atual.error;
            let variants = atual.data?.variants ?? [];
            for (const e of confirmados) variants = mesclarVarianteEspelho(variants, e.atual, e.input, camposSelecionados);
            const patch: Linha = { variants, updated_at: new Date().toISOString() };
            if (campoPermitido('Marca (fabricante)', camposSelecionados)) patch.vendor = confirmados[0]?.vendor;
            const gravado = await supabase.from('shopify_produtos').update(patch).eq('shopify_id', id).eq('updated_at', atual.data?.updated_at).select('shopify_id');
            if (gravado.error) throw gravado.error;
            if (!gravado.data?.length) throw new Error('Espelho Shopify mudou durante a correção. Atualize e tente de novo.');
            if (campoPermitido('Peso (g)', camposSelecionados)) {
              const pesos = confirmados.filter(e => e.invId && e.peso !== null).map(e => ({ inventory_item_id: e.invId, peso_g: e.peso, lido_em: new Date().toISOString() }));
              if (pesos.length) {
                const gravadoPeso = await supabase.from('shopify_variante_peso').upsert(pesos, { onConflict: 'inventory_item_id' });
                if (gravadoPeso.error) throw gravadoPeso.error;
              }
            }
          } catch (e) {
            for (const x of confirmados) {
              const r = resultados.find(r => r.sku === x.sku);
              if (r) { r.status = 'erro'; r.erro = `Shopify confirmado, mas espelho falhou: ${(e as Error).message}`; }
            }
          }
        }
      }

      const ok = resultados.filter((r) => r.status === "corrigido").length;
      const erro = resultados.filter((r) => r.status === "erro").length;
      const { error: logErr } = await supabase.from("integracoes_sync_log").insert({
        sistema: "shopify", tipo: "corrigir_produto_shopify",
        status: erro === 0 ? "sucesso" : ok > 0 ? "parcial" : "erro",
        registros_atualizados: ok, registros_erro: erro, iniciado_por: userId, duracao_ms: Date.now() - t0,
        detalhes: JSON.stringify({ skus, campos: body.campos, resultados }),
      });
      if (logErr) return json({ ok: false, erro: `Correções aplicadas, mas o log falhou: ${logErr.message}`, resultados }, 500);
    }
    return json({ ok: true, dry_run: dryRun, total: skus.length, resultados });
  } catch (e) {
    return json({ ok: false, erro: (e as Error).message, resultados }, 500);
  }
});
