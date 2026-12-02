import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import * as XLSX from "https://esm.sh/xlsx@0.18.5";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { pegarTrava } from "../_shared/catalogo-planilha/trava.ts";
import { ErroCatalogo } from "../_shared/catalogo-planilha/mensagens.ts";
import { obterArquivoMicrosoft } from "../_shared/catalogo-planilha/microsoft.ts";
import { camposDaLeitura, mapearLotes, ultimaLinhaComValor } from "../_shared/catalogo-planilha/leitura-lotes.ts";
import { resolverLeituraConteudo } from "../_shared/catalogo-planilha/referencia.ts";
import { ABA_CODIGOS, classificarPropostas, type Cartorio, type LinhaCatalogoNova, type LinhaCodigos } from "../_shared/catalogo-planilha/nascimento.ts";
import { analisarCelulaLoja, type LojaDim } from "../_shared/catalogo-planilha/lojas.ts";
import { analisarCelula, analisarNomeMeli, analisarAgrupamentoMeli, slugPorRotulo, CAMPOS_TEXTO_LONGO, TIPO_TEXTO_LONGO, TIPO_TEXTO_INTEGRAL, slugCabecalhoCatalogo, colunasNaoComparadas, linhaSoNascimento, donoCampo, normalizarCodigo, somenteLeitura, tiposColunasProduto, validarSlugs, vazio, type CampoCatalogo } from "../_shared/catalogo-planilha/comparacao.ts";

const Body = z.object({ acao: z.enum(["ler", "testar"]).default("ler"), reprocessar: z.boolean().default(false), arquivo_teste: z.string().regex(/^testes\/[\w./-]+\.xlsx$/).optional(), aba: z.string().min(1).max(100).optional(), cenario_teste: z.record(z.record(z.unknown())).optional() }).strict();
const ERRO_INTERROMPIDA = "Leitura interrompida antes de concluir (limite do servidor). Rode de novo.";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const erroTexto = (e: unknown) => e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  let leitura: string | null = null;
  let testando = false;
  let ator: string | null = null;
  let statusErro = "erro";
  let autorizado = false;
  let testarConexao = false;
  let trava: Awaited<ReturnType<typeof pegarTrava>> | null = null;
  const inicio = performance.now();
  let marco = inicio;
  const medicao: Record<string, number> = {};
  const medir = (etapa: string) => { const agora = performance.now(); medicao[etapa] = Math.round(agora - marco); marco = agora; console.log('[catalogo-medicao]', JSON.stringify({ id: leitura, etapa, ms: medicao[etapa] })); };
  let concluida = false;
  const interromper = () => {
    const runtime = (globalThis as unknown as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime;
    runtime?.waitUntil((async () => {
      try {
        if (leitura && !concluida) {
          const r = await sb.from('catalogo_planilha_leitura').update({ status: 'erro', erro: ERRO_INTERROMPIDA, totais: { em_andamento: false, medicao } }).eq('id', leitura).eq('status', 'erro');
          if (r.error) console.error('[catalogo-interrompida]', r.error.message);
        }
      } finally { await trava?.soltar(); }
    })());
  };
  addEventListener('beforeunload', interromper);
  try {
    const body = Body.parse(await req.json().catch(() => ({})));
    testarConexao = body.acao === "testar";
    const cron = !!req.headers.get("x-cron-secret");
    const negado = await gateCronOuSessao(req, sb, corsHeaders); if (negado) return negado;
    if (!cron) {
      const a = await exigirAcao(sb, req.headers.get("Authorization"), body.acao === "testar" ? "acao.credenciais_integracao.gravar" : "acao.produto_importar_planilha_cadastro", "ler catálogo");
      if (!a.ok) return json({ ok: false, erro: a.erro }, a.status);
      ator = a.userId;
    }
    autorizado = true;
    if (body.arquivo_teste || body.cenario_teste) {
      if (cron || !ator) throw new Error("Teste requer sessão de super administrador.");
      const r = await sb.rpc("has_role", { _user_id: ator, _role: "super_admin" });
      if (r.error || r.data !== true) return json({ ok: false, erro: "Teste exclusivo de super administrador." }, 403);
      if (!body.arquivo_teste) throw new Error("Cenário fake requer arquivo em testes/.");
      testando = true;
    }
    if (!testando && !testarConexao) {
      try { trava = await pegarTrava((nome, args) => sb.rpc(nome, args), "leitura", ator, cron, 90); }
      catch (e) {
        if (cron && e instanceof ErroCatalogo && e.status === 409) return json({ ok: true, status: "aguardando", mensagem: e.message });
        throw e;
      }
    }
    let arquivo;
    if (body.arquivo_teste) {
      const down = await sb.storage.from("catalogo-planilha").download(body.arquivo_teste);
      if (down.error || !down.data) throw down.error ?? new Error("Arquivo de teste ausente.");
      arquivo = { bytes: new Uint8Array(await down.data.arrayBuffer()), etag: null, aba: body.aba ?? "cadastro", nome: body.arquivo_teste, origemChave: "teste:" + body.arquivo_teste };
    } else arquivo = await obterArquivoMicrosoft(sb);
    if (body.acao === "testar") {
      const log = await sb.from("credenciais_integracao_log").insert({ nome: "m365_conexao", acao: "atualizado", descricao: `Teste de conexão OK — arquivo ${arquivo.nome}`, por: ator });
      if (log.error) throw log.error;
      return json({ ok: true, mensagem: `Conexão OK — ${arquivo.nome}`, bytes: arquivo.bytes.length });
    }
    medir('download');
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", arquivo.bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
    const ambiente = testando ? "teste" : "oficial";
    const anterior = await sb.from("catalogo_planilha_leitura").select("id,hash,status,totais").eq("ambiente", ambiente).eq("origem_chave", arquivo.origemChave).in("status", ["comparada", "aplicada_parcial", "aplicada", "sem_mudanca"]).order("lida_em", { ascending: false }).limit(1).maybeSingle();
    if (anterior.error) throw anterior.error;
    const id = crypto.randomUUID();
    const dia = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const path = `${testando ? "testes/leituras" : "historico"}/${dia}/${id}.xlsx`;
    const up = await sb.storage.from("catalogo-planilha").upload(path, arquivo.bytes, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    if (up.error) throw up.error;
    await trava?.verificar();
    const ins = await sb.from("catalogo_planilha_leitura").insert({ id, origem: cron ? "cron" : "manual", hash, etag: arquivo.etag, storage_path: path, ambiente, origem_chave: arquivo.origemChave, criado_por: ator, erro: null, totais: { em_andamento: true } });
    if (ins.error) throw ins.error; leitura = id;
    // A worker killed by the platform (CPU/memory) never reaches catch/beforeunload: close older orphans fail-loud.
    const orfas = await sb.from("catalogo_planilha_leitura").update({ status: "erro", erro: ERRO_INTERROMPIDA, totais: { em_andamento: false } }).eq("ambiente", ambiente).eq("totais->>em_andamento", "true").neq("id", id).lt("lida_em", new Date(Date.now() - 5 * 60_000).toISOString());
    if (orfas.error) throw orfas.error;
    medir('registro');
    if (!body.reprocessar && anterior.data?.hash === hash) {
      const conteudo = await resolverLeituraConteudo(anterior.data, async referenciaId => {
        const r = await sb.from('catalogo_planilha_leitura').select('id,hash,status,totais').eq('id', referenciaId).eq('ambiente', ambiente).eq('origem_chave', arquivo.origemChave).maybeSingle();
        if (r.error) throw r.error;
        return r.data;
      });
      const upd = await sb.from("catalogo_planilha_leitura").update({ status: "sem_mudanca", erro: null, totais: { leitura_referencia: conteudo.id } }).eq("id", id); if (upd.error) throw upd.error;
      concluida = true;
      return json({ ok: true, id, status: "sem_mudanca", testando });
    }
    const fichaQ = await sb.from("produto_ficha_nascimento").select("campo,importavel_planilha,onde_resolver,contexto_planilha");
    if (fichaQ.error) throw fichaQ.error;
    const ficha = fichaQ.data as CampoCatalogo[];
    const chaveServico = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const esquemaResposta = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/`, {
      headers: { apikey: chaveServico, Authorization: `Bearer ${chaveServico}`, Accept: "application/openapi+json" },
    });
    if (!esquemaResposta.ok) throw new Error(`Não foi possível consultar os tipos das colunas (${esquemaResposta.status}).`);
    const tiposProduto = tiposColunasProduto(await esquemaResposta.json());
    const colunasProduto = Object.keys(tiposProduto);
    // Lojas do produto: coluna da planilha → loja vem de loja_dim.slug_planilha (nunca de código).
    const lojasQ = await sb.from("loja_dim").select("slug,nome,ordem,slug_planilha,ativo").order("ordem");
    if (lojasQ.error) throw lojasQ.error;
    const lojaPorColuna = new Map((lojasQ.data ?? []).filter(l => l.ativo).map(l => [l.slug_planilha, l as LojaDim]));
    const colunasLoja = new Set((lojasQ.data ?? []).map(l => l.slug_planilha as string));
    medir('metadados');
    statusErro = "layout_quebrado";
    // Parse only the catalog sheet, and only up to the last slug column / last used row (cost: WORKER_RESOURCE_LIMIT).
    const wb = XLSX.read(arquivo.bytes, { type: "array", sheets: [arquivo.aba, ABA_CODIGOS], cellStyles: false, cellHTML: false, cellFormula: false, cellText: false });
    const ws = wb.Sheets[arquivo.aba]; if (!ws) throw new Error(`Layout quebrado: aba ${arquivo.aba} inexistente.`);
    const area = XLSX.utils.decode_range(ws["!ref"] ?? "A1");
    const cabecalho = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, range: { s: { r: 2, c: area.s.c }, e: { r: 2, c: area.e.c } } })[0] ?? [];
    let ultimaColuna = cabecalho.length - 1;
    while (ultimaColuna >= 0 && String(cabecalho[ultimaColuna] ?? "").trim() === "") ultimaColuna--;
    const slugs = cabecalho.slice(0, ultimaColuna + 1).map(slugCabecalhoCatalogo);
    // Human label may live in row 2 (legacy) or row 4 (v2), with machine slug in row 3.
    // Columns created by label only (v2: Nome Comercial - Meli., Agrupamento Meli, Descrição Tecnica, Descrição Comercial)
    // win over an older slug column of the same field, which is then read as ignored ("_" prefix).
    for (let c = 0; c <= area.e.c - area.s.c; c++) {
      for (const r of [1, 3]) {
        const slug = slugPorRotulo(ws[XLSX.utils.encode_cell({ r, c: area.s.c + c })]?.v);
        if (!slug) continue;
        slugs.forEach((s, i) => { if (i !== c && s === slug) slugs[i] = `_${slug}_anterior`; });
        slugs[c] = slug;
      }
    }
    for (let c = 0; c < slugs.length; c++) slugs[c] ??= '';
    const donos = slugs.map((_, c) => ws[XLSX.utils.encode_cell({r: 0, c: area.s.c + c})]?.v);
    // v2: the "Códigos e EAN" sheet owns the code↔EAN pair and the inner; without it the v1 behaviour stays intact.
    const wsCodigos = wb.Sheets[ABA_CODIGOS];
    const naoComparadas = colunasNaoComparadas(slugs, donos, !!wsCodigos);
    const layout = validarSlugs(slugs, ficha, colunasProduto, naoComparadas.ignorar, colunasLoja);
    let linhasCodigos: LinhaCodigos[] | null = null;
    if (wsCodigos) {
      const ac = XLSX.utils.decode_range(wsCodigos["!ref"] ?? "A1");
      const rc = XLSX.utils.sheet_to_json<unknown[]>(wsCodigos, { header: 1, raw: true, defval: null, blankrows: true, range: { s: ac.s, e: { r: Math.min(ac.e.r, ultimaLinhaComValor(wsCodigos, 0)), c: ac.e.c } } });
      const sc = (rc[2] ?? []).map(v => String(v ?? "").trim());
      const [ic, ie, ii] = ["cod_cadastro", "ean", "inner_qtd"].map(k => sc.indexOf(k));
      if (ic < 0 || ie < 0 || ii < 0) throw new Error(`Layout quebrado: aba ${ABA_CODIGOS} sem cod_cadastro, ean ou inner_qtd na linha 3.`);
      linhasCodigos = rc.slice(4).map((r, i) => ({ linha: i + 5, cod: r[ic], ean: r[ie], inner: r[ii] }));
    }
    statusErro = "erro";
    const codCol = slugs.indexOf("cod_cadastro");
    const campos = camposDaLeitura(slugs, naoComparadas.ignorar, ficha, somenteLeitura);
    const lojasPresentes = slugs.filter(s => lojaPorColuna.has(s));
    const colunas = slugs.map((s, c) => ({s, c: area.s.c + c})).filter(({s}) => campos.some(f => f.campo === s) || lojaPorColuna.has(s));
    const camposBase = [...campos.map(c => c.campo), ...lojasPresentes];
    const linhas = [];
    const ultimaLinha = Math.min(area.e.r, ultimaLinhaComValor(ws, 4));
    for (let r = 4; r <= ultimaLinha; r++) {
      const cod = normalizarCodigo(ws[XLSX.utils.encode_cell({r, c: area.s.c + codCol})]?.v);
      const valores = Object.fromEntries(colunas.map(({s,c}) => [s, ws[XLSX.utils.encode_cell({r,c})]?.v]));
      if (cod || Object.values(valores).some(v => !vazio(v))) linhas.push({ linha: r + 1, cod, valores });
    }
    const cods = [...new Set(linhas.map(r => r.cod).filter(Boolean))];
    medir('xlsx');
    const produtos = new Map<string, Record<string, unknown>>();
    const bases = new Map<string, unknown>();
    const vendeLoja = new Map<string, boolean>();
    await mapearLotes(cods, 150, 3, async bloco => {
      await trava?.verificar();
      const p = await sb.from("sncf_produtos").select(['cod_cadastro', ...campos.map(c => c.campo)].join(',')).in("cod_cadastro", bloco).returns<Record<string, unknown>[]>(); if (p.error) throw p.error;
      for (const x of p.data ?? []) produtos.set(String(x.cod_cadastro), x);
      if (lojasPresentes.length) {
        const pl = await sb.from("produto_loja").select("cod_cadastro,loja,vende").in("cod_cadastro", bloco).range(0, 9999); if (pl.error) throw pl.error;
        for (const x of pl.data ?? []) vendeLoja.set(`${x.cod_cadastro}|${x.loja}`, x.vende);
      }
      if (!testando && camposBase.length) for (let de = 0; ; de += 1000) {
        const b = await sb.from("catalogo_planilha_base").select("cod_cadastro,campo,valor").in("cod_cadastro", bloco).in('campo', camposBase).order("cod_cadastro").order("campo").range(de, de + 999); if (b.error) throw b.error;
        for (const x of b.data ?? []) bases.set(`${x.cod_cadastro}|${x.campo}`, x.valor);
        if (!b.data || b.data.length < 1000) break;
      }
    });
    medir('produtos_base');
    const mudancas: Record<string, unknown>[] = [], baseInicial: Record<string, unknown>[] = [];
    const vistos = new Set<string>();
    const catalogoSemCadastro: LinhaCatalogoNova[] = [];
    for (const linha of linhas) {
      if (vistos.has(linha.cod)) { mudancas.push({ cod_cadastro: linha.cod, campo: `_linha_${linha.linha}`, dono: "operacoes", tipo: "erro", erro: `Código repetido na linha ${linha.linha}` }); continue; }
      vistos.add(linha.cod);
      const produto = produtos.get(linha.cod);
      if (!produto && linha.cod) catalogoSemCadastro.push({ linha: linha.linha, cod: linha.cod, nome: vazio(linha.valores.nome_comercial) ? null : String(linha.valores.nome_comercial).trim(), origem: vazio(linha.valores.origem_prod) ? null : String(linha.valores.origem_prod) });
      // v2: codes without a product become birth proposals only, never cell rows.
      if (linhaSoNascimento(!!produto, !!linhasCodigos, linha.cod)) continue;
      if (!produto) { mudancas.push({ cod_cadastro: linha.cod || `(linha ${linha.linha})`, campo: "cod_cadastro", dono: "operacoes", tipo: "sem_cadastro", erro: "Código não existe no SNCF; encaminhar à Importação de PI." }); continue; }
      const fiscais: Record<string, unknown>[] = [];
      for (const campo of campos) {
        if ((linhasCodigos && campo.campo === "inner_qtd") || somenteLeitura(campo.campo) || !campo.importavel_planilha || vazio(linha.valores[campo.campo])) continue;
        const key = `${linha.cod}|${campo.campo}`;
        const fake = body.cenario_teste?.[key];
        const sistema = fake && "sistema" in fake ? fake.sistema : produto[campo.campo];
        const base = fake && "base" in fake ? fake.base : bases.has(key) ? bases.get(key) : sistema;
        const tipoColuna = campo.campo === 'descricao_produto' ? TIPO_TEXTO_INTEGRAL : CAMPOS_TEXTO_LONGO.has(campo.campo) ? TIPO_TEXTO_LONGO : tiposProduto[campo.campo] ?? "text";
        const celula = campo.campo === 'nome_comercial_ml' ? analisarNomeMeli(base, linha.valores[campo.campo], sistema, linha.linha)
          : campo.campo === 'agrupamento_meli' ? analisarAgrupamentoMeli(base, linha.valores[campo.campo], sistema, linha.linha)
          : analisarCelula(base, linha.valores[campo.campo], sistema, tipoColuna);
        if (celula.tipo === "erro") {
          mudancas.push({ cod_cadastro: linha.cod, campo: campo.campo, dono: donoCampo(campo), ...celula });
          continue;
        }
        if (!bases.has(key)) baseInicial.push({ cod_cadastro: linha.cod, campo: campo.campo, valor: celula.valor_sistema });
        const planilha = celula.valor_planilha;
        const tipo = celula.tipo;
        if (tipo) {
          const m = { cod_cadastro: linha.cod, campo: campo.campo, dono: donoCampo(campo), ...celula, tipo, erro: null as string | null, _planilha: planilha };
          (m.dono === "operacoes" ? fiscais : mudancas).push(m);
        }
      }
      for (const coluna of lojasPresentes) {
        if (vazio(linha.valores[coluna])) continue;
        const loja = lojaPorColuna.get(coluna)!;
        const key = `${linha.cod}|${coluna}`;
        const fake = body.cenario_teste?.[key];
        const sistema = fake && "sistema" in fake ? fake.sistema : vendeLoja.get(`${linha.cod}|${loja.slug}`) ?? null;
        const base = fake && "base" in fake ? fake.base : bases.has(key) ? bases.get(key) : undefined;
        const celula = analisarCelulaLoja(base, linha.valores[coluna], sistema);
        if (celula.tipo !== "erro" && !bases.has(key) && celula.valor_sistema != null) baseInicial.push({ cod_cadastro: linha.cod, campo: coluna, valor: celula.valor_sistema });
        if (celula.tipo) mudancas.push({ cod_cadastro: linha.cod, campo: coluna, dono: "produto", ...celula });
      }
      // One format check per product with all its fiscal fields (was one RPC per cell).
      if (fiscais.length) {
        const validar = await sb.rpc("fn_produto_formato_validar_patch", { p_cod_cadastro: linha.cod, p_campos: Object.fromEntries(fiscais.map(m => [m.campo, m._planilha])) });
        if (validar.error) throw validar.error;
        const motivos = new Map<string, string[]>();
        for (const v of (validar.data ?? []) as { campo: string; motivo: string }[]) motivos.set(v.campo, [...(motivos.get(v.campo) ?? []), v.motivo]);
        for (const { _planilha: _, ...m } of fiscais) {
          const erroCelula = motivos.get(String(m.campo))?.join("; ") || null;
          mudancas.push({ ...m, tipo: erroCelula ? "erro" : m.tipo, erro: erroCelula });
        }
      }
    }
    medir('comparacao_validacao');
    let propostas = null;
    if (linhasCodigos) {
      const cartorio = new Map<string, Cartorio>();
      for (let de = 0; ; de += 1000) {
        await trava?.verificar();
        const q = await sb.from("vw_catalogo_planilha_v2_codigos").select("ean,cod_cadastro,dun,inner_qtd,situacao").order("ean").range(de, de + 999);
        if (q.error) throw q.error;
        for (const c of q.data ?? []) cartorio.set(String(c.ean), c as Cartorio);
        if (!q.data || q.data.length < 1000) break;
      }
      propostas = classificarPropostas(linhasCodigos, cartorio, catalogoSemCadastro);
    }
    const totais = { v2: !!linhasCodigos, propostas, avisos: naoComparadas.avisos, colunas_ignoradas: layout.colunas_ignoradas, linhas: linhas.length, primeira_base: baseInicial.length, testando, mudanca: mudancas.filter(m => m.tipo === "mudanca").length, conflito: mudancas.filter(m => m.tipo === "conflito").length, ja_igual: mudancas.filter(m => m.tipo === "ja_igual").length, sem_cadastro: mudancas.filter(m => m.tipo === "sem_cadastro").length, erro: mudancas.filter(m => m.tipo === "erro").length };
    medir('cartorio');
    await trava?.verificar();
    const done = await sb.rpc("fn_catalogo_leitura_concluir", { p_leitura_id: id, p_status: "comparada", p_totais: totais, p_mudancas: mudancas, p_base_inicial: baseInicial }); if (done.error) throw done.error;
    medir('gravacao');
    medicao.total_ms = Math.round(performance.now() - inicio);
    console.log('[catalogo-medicao-total]', JSON.stringify(medicao));
    concluida = true;
    const limpa = await sb.from("catalogo_planilha_leitura").update({ erro: null, totais: { ...totais, medicao } }).eq("id", id); if (limpa.error) throw limpa.error;
    return json({ ok: true, id, status: "comparada", totais, testando, medicao });
  } catch (e) {
    const erro = erroTexto(e);
    if (e instanceof ErroCatalogo) return json({ ok: false, erro, codigo: e.codigo }, e.status);
    if (autorizado && testarConexao) await sb.from("credenciais_integracao_log").insert({ nome: "m365_conexao", acao: "atualizado", descricao: `Teste de conexão falhou — ${erro}`, por: ator });
    if (autorizado && leitura) await sb.from("catalogo_planilha_leitura").update({ status: statusErro, erro, totais: { em_andamento: false, medicao } }).eq("id", leitura);
    else if (autorizado && trava && !testando && !testarConexao) await sb.from("catalogo_planilha_leitura").insert({ origem: req.headers.get("x-cron-secret") ? "cron" : "manual", status: "erro", erro, criado_por: ator });
    return json({ ok: false, id: leitura, status: statusErro, erro }, e instanceof z.ZodError ? 400 : 500);
  } finally {
    removeEventListener('beforeunload', interromper);
    await trava?.soltar().catch(e => console.error("[catalogo-trava-soltar]", erroTexto(e)));
  }
});