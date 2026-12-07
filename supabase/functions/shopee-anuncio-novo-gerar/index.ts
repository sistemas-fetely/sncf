// SHOPEE-GERADOR (Flávio 06/12/2026, mapa-shopee-v1) — gerador da planilha de criação em massa da Shopee,
// irmão do ml-anuncio-novo-gerar. acao=previa: lê o modelo baixado da Shopee e lista os produtos elegíveis
// (ativos, fora kits, fase com shopee_anuncio ativo/pausado) com bloqueios e "já gerado". acao=gerar: recalcula
// tudo no servidor, recusa linha bloqueada, preenche a aba Modelo da linha 7 em diante (linhas 1–6 intactas) e
// grava a trilha shopee_anuncio_novo_geracao (modelo_hash UNIQUE = cada modelo gera uma vez).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { reservasPermitidas, type MidiaCompartilhada, type ParFoto, type Midia } from "../_shared/ml/fotos.ts";
import { escreverModeloShopee, lerModeloShopee, nomeArquivoShopee, type ModeloShopee } from "./modelo.ts";
import { CANAL_PRECO, montarShopee, type CategoriaShopee, type ProdutoShopee } from "./regras.ts";

const MAX_LINHAS_SHOPEE = 1001; // validação do modelo vai até a linha 1007 (dados a partir da 7)
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const Body = z.object({
  acao: z.enum(["previa", "gerar"]),
  arquivo_base64: z.string().min(10).max(30_000_000),
  arquivo_nome: z.string().min(1).max(200),
  itens: z.array(z.object({ sku: z.string().min(1).max(80) })).max(3000).optional(),
});
function b64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }
function deB64(s: string) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function sha256(u: Uint8Array) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(u).buffer))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

type Sb = SupabaseClient;
type RespostaConsulta = { data: unknown[] | null; error: { message: string } | null };
type Consulta = PromiseLike<RespostaConsulta> & {
  order(coluna: string): Consulta;
  range(de: number, ate: number): PromiseLike<RespostaConsulta>;
};
async function todos<T>(q: () => Consulta, ordem: string): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await q().order(ordem).range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as T[]));
    if (!data || data.length < 1000) return out;
  }
}
async function emBlocos<T>(chaves: string[], q: (b: string[]) => Consulta, rotulo: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < chaves.length; i += 200) {
    const { data, error } = await q(chaves.slice(i, i + 200));
    if (error) throw new Error(`${rotulo}: ${error.message}`);
    out.push(...((data ?? []) as unknown as T[]));
  }
  return out;
}

interface Base { sku: string; codigo_externo: string | null; cod_cadastro: string; grupo: string | null; nome_operacional: string | null; nome_comercial: string | null; nome_comercial_ml: string | null; agrupamento_meli: boolean | null; colecao: string | null; linha: string | null; cor: string | null; cor_nome: string | null; cor_shopee: string | null; estampa: string | null; descricao_produto: string | null; descricao_tecnica: string | null; qtd_kit: number | null; tamanho_numero: string | null; largura_cm: number | null; altura_cm: number | null; profundidade_cm: number | null; peso_g: number | null; fase_sncf: string | null }

async function carregar(sb: Sb) {
  const [categorias, fases, kits, refs, geracoes] = await Promise.all([
    todos<CategoriaShopee & { grupo: string }>(() => sb.from("shopee_categoria_map").select("grupo,categoria_id,categoria_path").eq("ativo", true), "grupo"),
    todos<{ slug: string; shopee_anuncio: string | null }>(() => sb.from("produto_fase_sncf_dim").select("slug,shopee_anuncio"), "slug"),
    todos<{ sku: string }>(() => sb.from("produto_kit").select("sku").eq("ativo", true), "sku"),
    todos<{ grupo: string; largura_cm: number; altura_cm: number; comprimento_cm: number; peso_kg: number }>(() => sb.from("xpm_medida_referencia").select("grupo,largura_cm,altura_cm,comprimento_cm,peso_kg"), "grupo"),
    todos<{ id: string; gerado_em: string; itens: { sku_interno?: string }[] }>(() => sb.from("shopee_anuncio_novo_geracao").select("id,gerado_em,itens"), "gerado_em"),
  ]);
  const fasesOk = fases.filter(f => f.shopee_anuncio === "ativo" || f.shopee_anuncio === "pausado");
  if (!fasesOk.length) return { produtos: [] as ProdutoShopee[], base: new Map<string, Base>(), jaGerado: new Map<string, string>() };
  const kit = new Set(kits.map(k => k.sku));
  const bases = (await todos<Base>(() => sb.from("sncf_produtos").select("sku,codigo_externo,cod_cadastro,grupo,nome_operacional,nome_comercial,nome_comercial_ml,agrupamento_meli,colecao,linha,cor,cor_nome,cor_shopee,estampa,descricao_produto,descricao_tecnica,qtd_kit,tamanho_numero,largura_cm,altura_cm,profundidade_cm,peso_g,fase_sncf").eq("ativo", true).in("fase_sncf", fasesOk.map(f => f.slug)), "sku")).filter(p => !kit.has(p.sku) && p.cod_cadastro);
  const skus = bases.map(p => p.sku);
  const [precos, manuais, estoques, retidos, midias, pares] = await Promise.all([
    emBlocos<{ sku: string; canais: Record<string, number | null> | null }>(skus, b => sb.from("vw_preco_canal").select("sku,canais").in("sku", b), "vw_preco_canal"),
    emBlocos<{ sku: string; preco: number | null }>(skus, b => sb.from("produto_loja").select("sku,preco").eq("loja", "shopee").in("sku", b), "produto_loja"),
    // Mesma fonte do estoque Bling "São Paulo": disponível do Site SP, zerado quando retido para B2B/VD.
    emBlocos<{ sku: string; disponivel: number | null }>(skus, b => sb.from("vw_estoque_centro").select("sku,disponivel").eq("centro", "SITE-SP").in("sku", b), "vw_estoque_centro"),
    todos<{ sku: string }>(() => sb.from("estoque_retencao_canal").select("sku").in("canal", ["B2B", "VD"]).is("liberado_em", null), "sku"),
    todos<MidiaCompartilhada>(() => sb.from("produto_midia").select("id,cod_cadastro,tipo,vinculo,principal,ordem,url_fonte,url_original,hash_sha256,shopify_product_id,largura_px,ativo,canais").eq("ativo", true).eq("tipo", "foto"), "id"),
    todos<ParFoto>(() => sb.from("sncf_produtos").select("sku,cod_cadastro,cor,cor_nome").eq("ativo", true), "sku"),
  ]);
  const cat = new Map(categorias.map(c => [c.grupo.trim().toLowerCase(), { categoria_id: Number(c.categoria_id), categoria_path: c.categoria_path }]));
  const preco = new Map(precos.map(p => [p.sku, p.canais?.[CANAL_PRECO] ?? null]));
  const manual = new Map(manuais.map(m => [m.sku, m.preco]));
  const retido = new Set(retidos.map(r => r.sku));
  const estoque = new Map<string, number>();
  for (const e of estoques) estoque.set(e.sku, (estoque.get(e.sku) ?? 0) + Number(e.disponivel ?? 0));
  const midiaCod = new Map<string, Midia[]>();
  for (const m of midias) midiaCod.set(m.cod_cadastro, [...(midiaCod.get(m.cod_cadastro) ?? []), m]);
  const ref = new Map(refs.map(r => [r.grupo, r]));
  const pausado = new Set(fases.filter(f => f.shopee_anuncio === "pausado").map(f => f.slug));
  const produtos: ProdutoShopee[] = bases.map(p => ({
    ...p, categoria: cat.get(String(p.grupo ?? "").trim().toLowerCase()) ?? null,
    preco_classico: preco.get(p.sku) ?? null, preco_shopee: manual.get(p.sku) ?? null, estoque: retido.has(p.sku) ? 0 : estoque.get(p.sku) ?? 0,
    midias: midiaCod.get(p.cod_cadastro) ?? [], medida_ref: ref.get(String(p.grupo)) ?? null, pausar: pausado.has(p.fase_sncf ?? ""),
  }));
  const reservas = reservasPermitidas(produtos, pares, midias);
  for (const p of produtos) p.fotos_produto_exclusivas = reservas.get(p.sku) ?? [];
  const jaGerado = new Map<string, string>();
  for (const g of geracoes) for (const it of g.itens ?? []) if (it.sku_interno) jaGerado.set(it.sku_interno, g.gerado_em);
  return { produtos, base: new Map(bases.map(b => [b.sku, b])), jaGerado };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ ok: false, erro: "Configuração da função ausente." }, 500);
  const sb = createClient(url, key);
  const perm = await exigirAcao(sb, req.headers.get("Authorization"), "acao.marketplace.sincronizar", "gerar a planilha de criação da Shopee");
  if (!perm.ok) return json({ ok: false, erro: perm.erro }, perm.status);
  if (!perm.userId) return json({ ok: false, erro: "Autor da geração ausente." }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const { acao, arquivo_base64, arquivo_nome, itens } = parsed.data;
  try {
    const bytes = deB64(arquivo_base64);
    const hash = await sha256(bytes);
    let modelo: ModeloShopee;
    try { modelo = lerModeloShopee(bytes); } catch (e) { return json({ ok: false, erro: `Não foi possível ler o modelo da Shopee: ${(e as Error).message}` }, 400); }
    const { data: usado, error: eu } = await sb.from("shopee_anuncio_novo_geracao").select("id,gerado_em").eq("modelo_hash", hash).maybeSingle();
    if (eu) throw new Error(`shopee_anuncio_novo_geracao: ${eu.message}`);
    const { produtos, base, jaGerado } = await carregar(sb);
    const linhas = montarShopee(produtos, new Set(modelo.colunas.keys()));

    if (acao === "previa") {
      return json({ ok: true, modelo_usado_em: usado?.gerado_em ?? null, aba: modelo.aba, colunas: modelo.colunas.size,
        linhas: linhas.map(l => { const b = base.get(l.sku); return {
          sku: l.sku, cod_cadastro: l.cod_cadastro, nome_comercial: b?.nome_comercial ?? null, colecao: b?.colecao ?? null, grupo: b?.grupo ?? null,
          categoria_path: l.categoria?.categoria_path ?? null, titulo: l.titulo, familia: l.familia, opcao: l.opcao, preco: l.preco, preco_origem: l.preco_origem,
          estoque: l.estoque, foto_url: l.fotos[0] ?? null, fotos: l.fotos.length, bloqueios: l.bloqueios, avisos: l.avisos, ja_gerado_em: jaGerado.get(l.sku) ?? null }; }) });
    }

    if (usado) return json({ ok: false, erro: "Este modelo já foi usado — baixe um novo na Shopee e suba de novo." }, 409);
    if (!itens?.length) return json({ ok: false, erro: "Nenhum produto marcado." }, 400);
    if (itens.length > MAX_LINHAS_SHOPEE) return json({ ok: false, erro: `O modelo da Shopee aceita no máximo ${MAX_LINHAS_SHOPEE} produtos por planilha (linhas 7 a 1007); foram marcados ${itens.length}. Divida a seleção e use outro modelo.` }, 400);
    if (new Set(itens.map(i => i.sku)).size !== itens.length) return json({ ok: false, erro: "SKU repetido na seleção." }, 400);
    const porSku = new Map(linhas.map(l => [l.sku, l]));
    const recusas: string[] = [];
    for (const it of itens) {
      const l = porSku.get(it.sku);
      if (!l) recusas.push(`${it.sku}: não é elegível (inativo, kit ou fase sem anúncio Shopee)`);
      else if (l.bloqueios.length) recusas.push(`${l.cod_cadastro}: ${l.bloqueios.join("; ")}`);
    }
    if (recusas.length) return json({ ok: false, erro: `Linhas bloqueadas — nada foi gerado: ${recusas.slice(0, 15).join(" | ")}${recusas.length > 15 ? " …" : ""}` }, 400);
    const marcados = new Set(itens.map(i => i.sku));
    const escolhidas = linhas.filter(l => marcados.has(l.sku));
    const saida = escreverModeloShopee(bytes, modelo, escolhidas.map(l => l.valores));
    const trilha = escolhidas.map((l, i) => ({ sku: l.valores.get("ps_sku_short"), sku_interno: l.sku, cod_cadastro: l.cod_cadastro, familia: l.familia, sku_pai: l.sku_pai,
      titulo: l.titulo, opcao: l.opcao, categoria_id: l.categoria?.categoria_id ?? null, preco: l.preco, preco_origem: l.preco_origem, estoque: l.estoque,
      pausar_apos_importar: l.avisos.some(a => a.startsWith("pausar")), regerado: jaGerado.has(l.sku), linha: 7 + i }));
    const id = crypto.randomUUID();
    const modeloPath = `shopee/${id}/modelo.xlsx`, arqPath = `shopee/${id}/gerado.xlsx`;
    const tipoXlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    for (const [path, b] of [[modeloPath, bytes], [arqPath, saida]] as const) {
      const { error } = await sb.storage.from("ml-planilhas").upload(path, b, { contentType: tipoXlsx, upsert: false });
      if (error) throw new Error(`Guardar ${path}: ${error.message}`);
    }
    const nome = nomeArquivoShopee(arquivo_nome, trilha.length);
    const { error: ei } = await sb.from("shopee_anuncio_novo_geracao").insert({ id, modelo_nome: arquivo_nome, modelo_hash: hash, modelo_path: modeloPath, arquivo_nome: nome, arquivo_path: arqPath, gerado_por: perm.userId, itens: trilha });
    if (ei) return json({ ok: false, erro: ei.code === "23505" ? "Este modelo já foi usado — baixe um novo na Shopee e suba de novo." : `shopee_anuncio_novo_geracao: ${ei.message}` }, ei.code === "23505" ? 409 : 500);
    return json({ ok: true, geracao_id: id, produtos: trilha.length, pausar_apos_importar: trilha.filter(t => t.pausar_apos_importar).map(t => t.cod_cadastro), arquivo_nome: nome, arquivo_base64: b64(saida) });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
