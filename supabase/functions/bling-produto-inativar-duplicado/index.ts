// BLING-INATIVAR-DUPLICADO (08/12/2026): ação genérica da Conciliação.
// Prévia por padrão; nunca DELETE; só PUT do card completo com situacao='I'.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { BlingHttpError, ensureFreshToken, makeBlingClient } from '../_shared/bling/bling-client.ts';
import { exigirAcao } from '../_shared/permissao-acao.ts';
import { documentosAbertosBling } from './documentos.ts';
import { clienteComLimite, eLimiteBling } from './limite.ts';
import { avaliarDuplicado, documentoApontaParaCard, norm, planejarProduto, type CardBase, type DocumentoRef, type PlanoProduto, type ProdutoBase } from './regras.ts';

const schema = z.object({
  dry_run: z.boolean().default(true),
  cods: z.array(z.string().trim().min(1)).min(1).max(50),
  cards: z.array(z.string().trim().regex(/^\d+$/)).max(100).optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.dry_run && !v.cards?.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Confirme os cards mostrados na prévia.' });
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const msg = (e: unknown) => eLimiteBling(e) ? 'Limite do Bling — tente de novo.' : e instanceof BlingHttpError ? `Bling ${e.status}: ${e.corpo.slice(0, 400)}` : e instanceof Error ? e.message : String(e);

// deno-lint-ignore no-explicit-any
async function todas(query: (de: number) => any) {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await query(de).range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

function acrescentar(mapa: Map<string, DocumentoRef[]>, card: CardBase, doc: DocumentoRef) {
  const chave = String(card.bling_id);
  const atual = mapa.get(chave) ?? [];
  if (!atual.some((d) => d.origem === doc.origem && d.tipo === doc.tipo && d.rotulo === doc.rotulo)) atual.push(doc);
  mapa.set(chave, atual);
}

// Pedido/NF do SNCF não aponta para card do Bling (o código do duplicado costuma ser o SKU interno):
// só documentos abertos NO BLING prendem um card.

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, erro: 'Use POST' }, 405);
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json({ ok: false, erro: 'Configuração da função ausente.' }, 500);
  const sb = createClient(url, key);
  try {
    const permissao = await exigirAcao(sb, req.headers.get('Authorization'), 'acao.produto_corrigir_externo', 'inativar card duplicado no Bling');
    if (!permissao.ok) return json({ ok: false, erro: permissao.erro }, permissao.status);
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
    const dryRun = parsed.data.dry_run;
    const cods = [...new Set(parsed.data.cods)];
    const selecionados = new Set(parsed.data.cards ?? []);

    const { data: produtos, error: ep } = await sb.from('sncf_produtos').select('cod_cadastro,sku,codigo_externo,nome_comercial').in('cod_cadastro', cods);
    if (ep) throw new Error(`ler catálogo: ${ep.message}`);
    const porCod = new Map((produtos ?? []).map((p) => [p.cod_cadastro, p as ProdutoBase]));
    const faltantes = cods.filter((c) => !porCod.has(c));
    if (faltantes.length) return json({ ok: false, erro: `Produto(s) não encontrado(s): ${faltantes.join(', ')}` }, 400);

    const todosCards = await todas(() => sb.from('produtos').select('id,bling_id,codigo,nome,ativo,situacao_bling').eq('ativo', true).order('id'));
    const externos = [...new Set((produtos ?? []).map((p) => String(p.codigo_externo ?? '').trim()).filter(Boolean))];
    const { data: canonicos, error: ec } = await sb.from('bling_card_canonico').select('sku,bling_id').in('sku', externos);
    if (ec) throw new Error(`ler cards canônicos: ${ec.message}`);
    const canonicoPorSku = new Map((canonicos ?? []).map((c) => [norm(c.sku), String(c.bling_id)]));

    const planos: PlanoProduto[] = cods.map((cod) => {
      const produto = porCod.get(cod)!;
      const cards = todosCards.filter((c) => [norm(produto.sku), norm(produto.codigo_externo)].includes(norm(c.codigo)));
      return planejarProduto(produto, cards, canonicoPorSku.get(norm(produto.codigo_externo)) ?? null);
    });
    const duplicados = planos.flatMap((p) => p.duplicados);
    if (!duplicados.length) return json({ ok: true, dry_run: dryRun, resumo: { produtos: cods.length, cards: 0, inativaria: 0, inativados: 0, bloqueados: 0, ja_inativos: 0, erros: 0 }, itens: planos.map((p) => ({ cod_cadastro: p.produto.cod_cadastro, sku: p.produto.sku, nome_comercial: p.produto.nome_comercial, oficial: p.oficial, duplicados: [], motivo: p.oficial ? 'Nenhum outro card ativo no espelho do Bling para este produto; a contagem de duplicados está desatualizada.' : 'Nenhum card ativo encontrado no espelho do Bling.' })) });

    const { data: situacoes, error: es } = await sb.from('bling_situacoes').select('bling_situacao_id,nome').eq('modulo_nome', 'Vendas').eq('ativo', true);
    if (es) throw new Error(`ler situações do Bling: ${es.message}`);

    const { data: cfg, error: eCfg } = await sb.from('integracoes_config').select('*').eq('sistema', 'bling').maybeSingle();
    if (eCfg || !cfg?.access_token) throw new Error(`Config Bling: ${eCfg?.message ?? 'Bling não conectado'}`);
    const client = clienteComLimite(makeBlingClient(sb, cfg, await ensureFreshToken(sb, cfg)));
    // Falha nesta leitura aborta a chamada inteira antes de qualquer PUT.
    const docsBling = await documentosAbertosBling(client, duplicados, situacoes ?? []);

    // deno-lint-ignore no-explicit-any
    const sincronizarEspelho = async (plano: PlanoProduto, card: CardBase, atual: any) => {
      const agora = new Date().toISOString();
      const { error } = await sb.from('produtos').update({ ativo: false, situacao_bling: 'I', detalhe_payload: { ...atual, situacao: 'I' }, updated_at: agora }).eq('bling_id', String(card.bling_id));
      if (error) throw new Error(`espelho produtos: ${error.message}`);
      const { error: eCache } = await sb.from('bling_produtos_cache').update({ detalhe_payload: { ...atual, situacao: 'I' }, atualizado_em: agora }).eq('bling_produto_id', Number(card.bling_id));
      if (eCache) throw new Error(`cache Bling: ${eCache.message}`);
      const codigos = [...new Set([plano.produto.sku, plano.produto.codigo_externo].filter(Boolean))] as string[];
      const { data: ativos, error: eAtivos } = await sb.from('produtos').select('bling_id').eq('ativo', true).in('codigo', codigos);
      if (eAtivos) throw new Error(`recontar cards: ${eAtivos.message}`);
      const { error: eCanonico } = await sb.from('bling_card_canonico').update({ n_candidatos: ativos?.length ?? 0, atualizado_em: agora }).eq('sku', plano.produto.codigo_externo);
      if (eCanonico) throw new Error(`contador do canônico: ${eCanonico.message}`);
    };

    const itens = [];
    for (const plano of planos) {
      const saidaCards = [];
      let oficial = plano.oficial;
      let falhaOficial: string | null = null;
      if (oficial) {
        try {
          const atualOficial = (await client.get(`/produtos/${encodeURIComponent(String(oficial.bling_id))}`))?.data;
          if (!atualOficial?.id || String(atualOficial.id) !== String(oficial.bling_id)) throw new Error('O card oficial não pôde ser confirmado no Bling.');
          oficial = { ...oficial, codigo: String(atualOficial.codigo ?? oficial.codigo ?? ''), nome: String(atualOficial.nome ?? oficial.nome ?? '') };
          if (norm(atualOficial.situacao) !== 'A') falhaOficial = 'O card oficial não está ativo no Bling; nenhum duplicado pode ser inativado.';
        } catch (e) { falhaOficial = msg(e); }
      }
      for (const card of plano.duplicados) {
        const base = { bling_id: String(card.bling_id), codigo: card.codigo, nome: card.nome, saldo: null as number | null, situacao: null as string | null, pode: false, resultado: 'bloqueado', motivos: [...card.motivos], documentos: [] as DocumentoRef[] };
        if (falhaOficial) {
          base.motivos.push(falhaOficial);
          saidaCards.push(base);
          continue;
        }
        try {
          const atual = (await client.get(`/produtos/${encodeURIComponent(String(card.bling_id))}`))?.data;
          if (!atual?.id || String(atual.id) !== String(card.bling_id)) throw new Error('GET /produtos devolveu card ausente ou divergente.');
          if (norm(atual.codigo) !== norm(card.codigo)) throw new Error(`O código mudou no Bling (${String(atual.codigo ?? '')}); refaça a prévia antes de inativar.`);
          const documentos = docsBling.get(String(card.bling_id)) ?? [];
          const avaliacao = avaliarDuplicado(card, atual, documentos);
          Object.assign(base, { codigo: String(atual.codigo ?? card.codigo ?? ''), nome: String(atual.nome ?? card.nome ?? ''), saldo: avaliacao.saldo, situacao: avaliacao.situacao, motivos: avaliacao.motivos, documentos });
          if (avaliacao.ja_inativo) {
            base.resultado = 'ja_inativo';
            if (!dryRun) await sincronizarEspelho(plano, card, atual);
          } else if (!avaliacao.pode) {
            base.resultado = 'bloqueado';
          } else if (dryRun) {
            base.pode = true;
            base.resultado = 'inativaria';
          } else if (!selecionados.has(String(card.bling_id))) {
            base.resultado = 'fora_da_confirmacao';
          } else {
              await client.put(`/produtos/${encodeURIComponent(String(card.bling_id))}`, { ...atual, situacao: 'I' });
            base.resultado = 'inativado';
            try {
              await sincronizarEspelho(plano, card, atual);
            } catch (e) {
              base.resultado = 'erro';
              base.motivos.push(`O card foi inativado no Bling, mas o espelho/contador falhou: ${msg(e)}`);
            }
          }
        } catch (e) {
          base.resultado = 'erro';
          base.motivos.push(msg(e));
        }
        saidaCards.push(base);
      }
      itens.push({ cod_cadastro: plano.produto.cod_cadastro, sku: plano.produto.sku, nome_comercial: plano.produto.nome_comercial, oficial, duplicados: saidaCards });
    }
    const cardsSaida = itens.flatMap((i) => i.duplicados);
    const resumo = {
      produtos: itens.length,
      cards: cardsSaida.length,
      inativaria: cardsSaida.filter((c) => c.resultado === 'inativaria').length,
      inativados: cardsSaida.filter((c) => c.resultado === 'inativado').length,
      bloqueados: cardsSaida.filter((c) => c.resultado === 'bloqueado').length,
      ja_inativos: cardsSaida.filter((c) => c.resultado === 'ja_inativo').length,
      erros: cardsSaida.filter((c) => c.resultado === 'erro').length,
    };
    const { error: eLog } = await sb.from('bling_produto_codigo_troca_log').insert({ dry_run: dryRun, resumo: { sentido: 'inativar_card_duplicado', dry_run: dryRun, ...resumo }, itens });
    if (eLog) return json({ ok: false, erro: `log: ${eLog.message}`, dry_run: dryRun, resumo, itens }, 500);
    return json({ ok: resumo.erros === 0, dry_run: dryRun, resumo, itens });
  } catch (e) {
    return json({ ok: false, erro: msg(e) }, 500);
  }
});
