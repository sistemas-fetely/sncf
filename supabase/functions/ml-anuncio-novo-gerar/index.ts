// ETAPA 3 ML-PLANILHA (29/11/2026) — gerador do anúncio novo ("Anunciar em massa").
// acao=previa: lê o modelo enviado, lista os produtos elegíveis de cada aba presente (ativos, sem anúncio no ML,
//   com categoria, fora kits) com título/preço/fotos/bloqueios. acao=gerar: recalcula tudo no servidor, recusa
//   linha bloqueada, preenche o mesmo modelo (linhas 1–8 intactas) e grava a trilha ml_anuncio_novo_geracao.
// Uso único: o hash do modelo é UNIQUE na trilha — um modelo baixado gera uma vez.
// ignorar_anuncios_existentes (default false): reset do catálogo ignora os espelhos apenas na elegibilidade.
// Cor do nome comercial diferente de cor_nome: aviso informativo, nunca bloqueia nem muda o agrupamento.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { escreverModelo, lerModelo, nomeArquivoAnuncioNovo, type AbaModelo, type Valor } from "./modelo.ts";
import { abaDaCategoria, corVariacao, descricaoMl, montarLinhas, type Atributo, type Produto, type TipoAnuncio, type Midia } from "./regras.ts";
import { reservasPermitidas, selecionarFotos, type MidiaCompartilhada, type ParFoto } from './fotos.ts';
import { variacoesPorFamilia } from './variacoes.ts';
import { familiasPorTitulo, ordenarCores, chaveFamilia } from "./familias.ts";
import { carregarElegiveis, auditoriaReset, type Elegivel } from './elegibilidade.ts';
import { titulosDosProdutos, identidadeFamilia, bloqueiosAgrupamentoNao } from './titulos.ts';
import { avisoCor } from './aviso-cor.ts';
import { anuncioCasaProduto } from './codigos.ts';
import { exigirCodigoExterno } from '../_shared/produto-codigo.ts';

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const Body = z.object({
  acao: z.enum(["previa", "gerar"]),
  arquivo_base64: z.string().min(10).max(30_000_000),
  arquivo_nome: z.string().min(1).max(200),
  agrupar_por_cor: z.boolean().default(true),
  ignorar_anuncios_existentes: z.boolean().default(false),
  tipos: z.array(z.string().min(1).max(60)).min(1).max(5).optional(),
  itens: z.array(z.object({ sku: z.string().min(1).max(80), titulo: z.string().max(200).nullish(), descricao: z.string().max(5000).nullish() })).max(3000).optional(),
});
function b64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }
function deB64(s: string) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function sha256(u: Uint8Array) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(u).buffer))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

// deno-lint-ignore no-explicit-any
type Sb = any;
type ProdutoBase = Omit<Produto, "categoria_path" | "valores" | "canais" | "preco_manual" | "midias" | "medida_ref">;
async function todos<T>(q: () => Sb, ordem: string): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await q().order(ordem).range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
async function emBlocos<T>(chaves: string[], q: (b: string[]) => Sb, rotulo: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < chaves.length; i += 200) {
    const { data, error } = await q(chaves.slice(i, i + 200));
    if (error) throw new Error(`${rotulo}: ${error.message}`);
    out.push(...(data ?? []));
  }
  return out;
}

async function carregar(sb: Sb, abas: AbaModelo[], reset: boolean) {
  // A lista normal e o reset compartilham a RPC que também alimenta vw_ml_sem_anuncio.
  const [mapa, canais, elegibilidade, refs, anunciosBling, anunciosMl, fichasMl, coresMl, fases] = await Promise.all([
    todos<Atributo>(() => sb.from("ml_atributo_map").select("categoria_path,coluna,fonte,valor,ordem").eq("ativo", true), "coluna"),
    todos<{ slug: string; rotulo: string }>(() => sb.from("fop_preco_canal_parametro").select("slug,rotulo,ordem").eq("ativo", true).like("slug", "ml\\_%"), "ordem"),
    carregarElegiveis(reset, modo => todos<Elegivel>(() => sb.rpc('fn_ml_produtos_elegiveis', { p_reset: modo }).select('sku,cod_cadastro,categoria_path,valores'), 'sku'), categoria => !!abaDaCategoria(abas, categoria)),
    todos<{ grupo: string; largura_cm: number; altura_cm: number; comprimento_cm: number; peso_kg: number }>(() => sb.from("xpm_medida_referencia").select("grupo,largura_cm,altura_cm,comprimento_cm,peso_kg"), "grupo"),
    reset ? [] : todos<{ sku: string; titulo: string | null }>(() => sb.from('bling_anuncio').select('id,sku,titulo').is('sumiu_em', null).not('sku', 'is', null), 'id'),
    reset ? [] : todos<{ sku: string; titulo: string | null }>(() => sb.from('ml_anuncio_planilha').select('mlb,sku,titulo').not('sku', 'is', null), 'mlb'),
    reset ? [] : todos<{ sku: string; titulo: string | null }>(() => sb.from('ml_ficha_planilha').select('mlb,sku,titulo').not('sku', 'is', null), 'mlb'),
    todos<{ cor_sncf: string; cor_ml: string }>(() => sb.from('ml_cor_ajuste').select('cor_sncf,cor_ml'), 'cor_sncf'),
    todos<{ slug: string; ml_anuncio: string | null }>(() => sb.from('produto_fase_sncf_dim').select('slug,ml_anuncio'), 'slug'),
  ]);
  if (!canais.length) throw new Error("Nenhum canal ML ativo em fop_preco_canal_parametro (ml_*).");
  // Tipo de anúncio = rótulo do canal sem o prefixo do marketplace ("ML Clássico" → "Clássico").
  const tipos: TipoAnuncio[] = canais.map((c) => ({ slug: c.slug, texto: c.rotulo.replace(/^ML\s+/i, "").trim() }));
  // A categoria precisa estar no modelo enviado; o restante da elegibilidade já veio resolvido pela view.
  const eleg = elegibilidade.elegiveis;
  const skus = eleg.map((f) => f.sku);
  const [prods, precos, manuais, midias, paresAtivos] = await Promise.all([
    emBlocos<ProdutoBase>(skus, (b) => sb.from("sncf_produtos").select("sku,codigo_externo,cod_cadastro,grupo,tipo,nome_operacional,nome_comercial,nome_comercial_ml,agrupamento_meli,colecao,linha,cor,cor_nome,estampa,descricao_produto,descricao_tecnica,qtd_kit,tamanho_numero,largura_cm,altura_cm,profundidade_cm,peso_g,fase_sncf").eq("ativo", true).in("sku", b), "sncf_produtos"),
    emBlocos<{ sku: string; canais: Record<string, number | null> }>(skus, (b) => sb.from("vw_preco_canal").select("sku,canais").in("sku", b), "vw_preco_canal"),
    emBlocos<{ sku: string; preco: number | null }>(skus, (b) => sb.from("produto_loja").select("sku,preco").eq("loja", "ml").in("sku", b), "produto_loja"),
    todos<MidiaCompartilhada>(() => sb.from('produto_midia').select('id,cod_cadastro,tipo,vinculo,principal,ordem,url_fonte,url_original,hash_sha256,shopify_product_id,largura_px,ativo,canais').eq('ativo', true).eq('tipo', 'foto'), 'id'),
    todos<ParFoto>(() => sb.from('sncf_produtos').select('sku,cod_cadastro,cor,cor_nome').eq('ativo', true), 'sku'),
  ]);
  const porSku = new Map(prods.map((p) => [p.sku as string, p]));
  const precoSku = new Map(precos.map((p) => [p.sku, p.canais]));
  const manual = new Map(manuais.map((m) => [m.sku, m.preco]));
  const midiaCod = new Map<string, Midia[]>();
  for (const m of midias) { const k = m.cod_cadastro; midiaCod.set(k, [...(midiaCod.get(k) ?? []), m]); }
  const ref = new Map(refs.map((r) => [r.grupo, r]));
  const produtos: Produto[] = eleg.flatMap((f) => {
    const p = porSku.get(f.sku); if (!p) return [];
    return [{
      ...p, categoria_path: f.categoria_path, valores: f.valores ?? {}, canais: precoSku.get(f.sku) ?? {},
      preco_manual: manual.get(f.sku) ?? null, midias: midiaCod.get(f.cod_cadastro) ?? [],
      medida_ref: ref.get(String(p.grupo)) ?? null,
    } as Produto];
  });
  const reservas = reservasPermitidas(produtos, paresAtivos, midias);
  for (const p of produtos) p.fotos_produto_exclusivas = reservas.get(p.sku) ?? [];
  const espelho = [...anunciosBling, ...anunciosMl, ...fichasMl];
  const anunciadosSkus = [...new Set(espelho.map(a => a.sku))];
  const lerBases = (campo: string) => emBlocos<ProdutoBase>(anunciadosSkus, b => sb.from('sncf_produtos').select('sku,codigo_externo,grupo,colecao,cor,cor_nome,estampa,nome_operacional,nome_comercial,nome_comercial_ml,agrupamento_meli,qtd_kit,tamanho_numero').eq('ativo', true).in(campo, b), 'produtos anunciados');
  const [basesInternas, basesExternas] = await Promise.all([lerBases('sku'), lerBases('codigo_externo')]);
  const bases = [...new Map([...basesInternas, ...basesExternas].map(p => [p.sku, p])).values()];
  const fichas = await emBlocos<{ sku: string; categoria_path: string; valores: Record<string, string | null> }>(bases.map(p => p.sku), b => sb.from('vw_ml_ficha_produto').select('sku,categoria_path,valores').in('sku', b), 'fichas anunciadas');
  const basesSku = new Map(bases.map(p => [p.sku, p]));
  const anunciadas = fichas.flatMap(f => {
    const p = basesSku.get(f.sku), aba = abaDaCategoria(abas, f.categoria_path ?? '');
    if (!p || !aba) return [];
    return espelho.filter(a => anuncioCasaProduto(a.sku, p)).map(a => ({ sku: f.sku, aba: aba.nome, categoria_path: f.categoria_path,
      titulo: identidadeFamilia(p as Produto), titulo_anuncio: a.titulo, cor_variacao: corVariacao(f, mapa), precos: {} }));
  });
  return { mapa, tipos, produtos, anunciadas, normalTotal: elegibilidade.normalTotal, semAba: elegibilidade.semAba, coresMl: new Map(coresMl.map(c => [c.cor_sncf, c.cor_ml])),
    // Fase SNCF decide via produto_fase_sncf_dim.ml_anuncio; a planilha de criação não tem status, então 'pausado' vira aviso.
    pausar: new Set(produtos.filter(p => fases.find(f => f.slug === p.fase_sncf)?.ml_anuncio === 'pausado').map(p => p.sku)) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json({ ok: false, erro: 'Configuração da função ausente.' }, 500);
  const sb = createClient(url, key);
  const perm = await exigirAcao(sb, req.headers.get("Authorization"), "acao.marketplace.sincronizar", "gerar anúncios novos do Mercado Livre");
  if (!perm.ok) return json({ ok: false, erro: perm.erro }, perm.status);
  if (!perm.userId) return json({ ok: false, erro: 'Autor da geração ausente.' }, 401);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
  const { acao, arquivo_base64, arquivo_nome, itens } = parsed.data;
  try {
    const bytes = deB64(arquivo_base64);
    const hash = await sha256(bytes);
    let abas: AbaModelo[];
    try { abas = lerModelo(bytes); } catch (e) { return json({ ok: false, erro: `Não foi possível ler o modelo: ${(e as Error).message}` }, 400); }
    if (!abas.length) return json({ ok: false, erro: "O arquivo não tem nenhuma aba de categoria (linha 1 com o caminho e linha 3 com o cabeçalho)." }, 400);
    const { data: usado, error: eu } = await sb.from("ml_anuncio_novo_geracao").select("id,gerado_em").eq("modelo_hash", hash).maybeSingle();
    if (eu) throw new Error(`ml_anuncio_novo_geracao: ${eu.message}`);
    const reset = parsed.data.ignorar_anuncios_existentes;
    const { mapa, tipos: todosTipos, produtos, anunciadas, normalTotal, semAba, coresMl, pausar } = await carregar(sb, abas, reset);
    const escolhidos = parsed.data.tipos;
    const tipos = escolhidos ? todosTipos.filter((t) => escolhidos.includes(t.slug)) : todosTipos;
    if (!tipos.length) return json({ ok: false, erro: "Nenhum tipo de anúncio válido escolhido." }, 400);
    const individuais = titulosDosProdutos(produtos, false), agrupados = titulosDosProdutos(produtos, true);
    const camposVariacao = (p: Produto) => ({ cor_nome: corVariacao(p, mapa), estampa: p.estampa ?? null, cor_ajustada: p.cor ? coresMl.get(p.cor) ?? p.cor : null });
    const chaveBase = (p: Produto) => JSON.stringify([p.categoria_path, identidadeFamilia(p)]);
    const edicoesFamilia = new Map<string, string>();
    if (parsed.data.agrupar_por_cor && acao === 'gerar') {
      const porSku = new Map(produtos.map(p => [p.sku, p]));
      for (const it of itens ?? []) {
        const p = porSku.get(it.sku);
        if (!p || it.titulo == null) continue;
        const chave = chaveBase(p), titulo = it.titulo.trim();
        const anterior = edicoesFamilia.get(chave);
        if (anterior !== undefined && anterior !== titulo) return json({ ok: false, erro: 'Títulos diferentes enviados para a mesma família.' }, 400);
        edicoesFamilia.set(chave, titulo);
      }
    }
    const titulosEfetivos = new Map(produtos.map(p => [p.sku, parsed.data.agrupar_por_cor ? edicoesFamilia.get(chaveBase(p)) ?? agrupados.get(p.sku)?.titulo ?? '' : itens?.find(it => it.sku === p.sku)?.titulo?.trim() ?? individuais.get(p.sku)?.titulo ?? '']));
    const variacoes = variacoesPorFamilia(produtos.map(p => ({ sku: p.sku, categoria_path: p.categoria_path, aba: abaDaCategoria(abas, p.categoria_path)?.nome ?? '', titulo: titulosEfetivos.get(p.sku) ?? '', ...camposVariacao(p) })), parsed.data.agrupar_por_cor);

    // Agrupamento Meli = Não com título igual ao de outro elegível: o ML juntaria sozinho, então bloqueia.
    const bloqueioNao = bloqueiosAgrupamentoNao(produtos, titulosEfetivos);
    const juntarBloqueio = (...b: (string | undefined)[]) => b.filter(Boolean).join('; ') || undefined;
    const avisosCor = new Map(produtos.map(p => [p.sku, avisoCor(p)]));

    if (acao === "previa") {
      const linhas = produtos.map((p) => {
        const aba = abaDaCategoria(abas, p.categoria_path);
        if (!aba) throw new Error(`Categoria fora do modelo: ${p.categoria_path}`);
        const individual = individuais.get(p.sku), agrupado = agrupados.get(p.sku);
        if (!individual || !agrupado) throw new Error(`Título não resolvido: ${p.sku}`);
        const variacao = variacoes.get(p.sku);
        const ls = montarLinhas(p, aba, mapa, tipos, { titulo: parsed.data.agrupar_por_cor ? agrupado.titulo : individual.titulo, titulo_bloqueio: juntarBloqueio(parsed.data.agrupar_por_cor ? agrupado.bloqueio : individual.bloqueio, bloqueioNao.get(p.sku)), variacao: variacao?.valor });
        const fotos = selecionarFotos(p);
        return { sku: p.sku, cod_cadastro: p.cod_cadastro, nome_comercial: p.nome_comercial, nome_operacional: p.nome_operacional ?? null, categoria_path: p.categoria_path, aba: aba.nome,
          titulo: individual.titulo, titulo_origem: individual.origem, titulo_sem_cor: agrupado.titulo, titulo_familia_base: identidadeFamilia(p), titulo_familia_origem: agrupado.origem, titulo_familia_aviso: agrupado.aviso, aviso_cor: avisosCor.get(p.sku) ?? null, ...camposVariacao(p), cor_variacao: variacao?.valor ?? null, variacao_fonte: variacao?.fonte ?? 'cor_nome', foto_url: fotos.urls[0] ?? null, foto_origem: fotos.origem,
          descricao: descricaoMl(p).texto, descricao_origem: descricaoMl(p).origem, fotos: fotos.urls.length, pausar_apos_importar: pausar.has(p.sku),
          precos: Object.fromEntries(ls.map((l) => [l.tipo.slug, l.preco])), bloqueios: [...new Set(ls.flatMap((l) => l.bloqueios))] };
      }).sort((a, b) => a.cod_cadastro.localeCompare(b.cod_cadastro));
      return json({ ok: true, modo_reset: reset, elegiveis_normal: normalTotal, modelo_usado_em: usado?.gerado_em ?? null, tipos: todosTipos, abas: abas.map((a) => ({ nome: a.nome, categoria: a.categoria, colunas: a.colunas.length })), linhas, anunciadas, sem_aba: semAba });
    }

    if (usado) return json({ ok: false, erro: "Este modelo já foi usado — baixe um novo no ML e suba de novo." }, 409);
    if (!itens?.length) return json({ ok: false, erro: "Nenhum produto marcado." }, 400);
    const porSku = new Map(produtos.map((p) => [p.sku, p]));
    const porAba = new Map<string, Map<string, Valor>[]>();
    const trilha: Record<string, unknown>[] = [];
    const auditoria = auditoriaReset(reset, perm.userId, new Date().toISOString());
    const recusas: string[] = [];
    if (new Set(itens.map(it => it.sku)).size !== itens.length) return json({ ok: false, erro: 'SKU repetido na seleção.' }, 400);
    const selecao = itens.map(it => {
      const p = porSku.get(it.sku);
      return { ...it, aba: p ? abaDaCategoria(abas, p.categoria_path)?.nome ?? '' : '', categoria_path: p?.categoria_path ?? '',
        titulo: titulosEfetivos.get(it.sku) ?? '', cor_variacao: variacoes.get(it.sku)?.valor ?? null, precos: p?.canais ?? {} };
    });
    if (parsed.data.agrupar_por_cor) {
      const bloqueadas = familiasPorTitulo(selecao).filter(f => f.bloqueios.length);
      if (bloqueadas.length) return json({ ok: false, erro: bloqueadas.map(f => `${f.titulo}: ${f.bloqueios.join('; ')}`).join(' | ') }, 400);
    }
    for (const it of ordenarCores(selecao)) {
      const p = porSku.get(it.sku);
      if (!p) { recusas.push(`${it.sku}: não é elegível (já anunciado, kit, sem categoria ou categoria fora do modelo)`); continue; }
      const aba = abaDaCategoria(abas, p.categoria_path);
      if (!aba) { recusas.push(`${it.sku}: categoria fora do modelo`); continue; }
      const ls = montarLinhas(p, aba, mapa, tipos, { titulo: it.titulo, descricao: it.descricao, titulo_bloqueio: juntarBloqueio(parsed.data.agrupar_por_cor && !edicoesFamilia.has(chaveBase(p)) ? agrupados.get(p.sku)?.bloqueio : undefined, bloqueioNao.get(p.sku)), variacao: variacoes.get(p.sku)?.valor });
      const bl = [...new Set(ls.flatMap((l) => l.bloqueios))];
      if (bl.length) { recusas.push(`${it.sku}: ${bl.join("; ")}`); continue; }
      for (const l of [...ls].sort((a, b) => a.tipo.texto.localeCompare(b.tipo.texto, 'pt-BR'))) {
        porAba.set(aba.nome, [...(porAba.get(aba.nome) ?? []), l.valores]);
        trilha.push({ ...auditoria, cod_cadastro: p.cod_cadastro, sku: exigirCodigoExterno(p.sku, p.codigo_externo), categoria_path: p.categoria_path, aba: aba.nome, titulo: it.titulo,
          familia: parsed.data.agrupar_por_cor ? chaveFamilia(it) : null, aviso_cor: avisosCor.get(p.sku) ?? null, tipo_anuncio: l.tipo.texto, canal: l.tipo.slug, pausar_apos_importar: pausar.has(p.sku), preco: l.preco, linha: 8 + (porAba.get(aba.nome)?.length ?? 0) });
      }
    }
    if (recusas.length) return json({ ok: false, erro: `Linhas bloqueadas — nada foi gerado: ${recusas.slice(0, 15).join(" | ")}${recusas.length > 15 ? " …" : ""}` }, 400);
    const saida = escreverModelo(bytes, porAba, abas.map((a) => a.nome));
    const id = crypto.randomUUID();
    const modeloPath = `anuncio-novo/${id}/modelo.xlsx`, arqPath = `anuncio-novo/${id}/gerado.xlsx`;
    const tipoXlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    for (const [path, b] of [[modeloPath, bytes], [arqPath, saida]] as const) {
      const { error } = await sb.storage.from("ml-planilhas").upload(path, b, { contentType: tipoXlsx, upsert: false });
      if (error) throw new Error(`Guardar ${path}: ${error.message}`);
    }
    const nome = nomeArquivoAnuncioNovo(arquivo_nome, trilha.length);
    const { error: ei } = await sb.from("ml_anuncio_novo_geracao").insert({ id, modelo_nome: arquivo_nome, modelo_hash: hash, modelo_path: modeloPath, arquivo_nome: nome, arquivo_path: arqPath, gerado_por: perm.userId, itens: trilha });
    if (ei) return json({ ok: false, erro: ei.code === "23505" ? "Este modelo já foi usado — baixe um novo no ML e suba de novo." : `ml_anuncio_novo_geracao: ${ei.message}` }, ei.code === "23505" ? 409 : 500);
    const pausarLista = [...new Set(trilha.filter(t => t.pausar_apos_importar).map(t => t.cod_cadastro as string))];
    return json({ ok: true, geracao_id: id, anuncios: trilha.length, pausar_apos_importar: pausarLista, arquivo_nome: nome, arquivo_base64: b64(saida) });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
