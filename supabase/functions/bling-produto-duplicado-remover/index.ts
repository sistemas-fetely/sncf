// Remove só duplicados de SKU interno que possuem par codigo_externo no cache.
// Saldo fresco deve ser zero, salvo positivo com permitir_saldo explicitamente true.
// DELETE recusado por 4xx → PUT do card inteiro com situacao I. dry_run é o padrão.
// Auth e log iguais à troca de código; nenhum card canônico é renomeado.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { ensureFreshToken, makeBlingClient } from '../_shared/bling/bling-client.ts';
import { gateCronOuSessao } from '../_shared/gate-cron.ts';
import { exigirAcao } from '../_shared/permissao-acao.ts';
import { selecionarAlvos } from './alvos.ts';
import { removerAlvo, type Item } from './remover.ts';

const schema = z.object({
  dry_run: z.boolean().default(true),
  permitir_saldo: z.boolean().default(false),
  limite: z.number().int().positive().default(70),
  cods: z.array(z.string().trim().min(1)).optional(),
}).strict();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const THROTTLE_MS = 400;
const BUDGET_MS = 110_000;
// deno-lint-ignore no-explicit-any
async function todas(query: (de: number) => any) {
  // deno-lint-ignore no-explicit-any
  const rows: any[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await query(de).range(de, de + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, erro: 'Use POST' }, 405);
  const inicio = Date.now();
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json({ ok: false, erro: 'Configuração da função ausente.' }, 500);
  const sb = createClient(url, key);
  try {
    const negado = await gateCronOuSessao(req, sb, corsHeaders);
    if (negado) return negado;
    if (!req.headers.get('x-cron-secret')) {
      const p = await exigirAcao(sb, req.headers.get('Authorization'), 'acao.produto_corrigir_externo', 'remover duplicados do Bling');
      if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
    }
    const corpo = await req.json().catch(() => null);
    const parsed = schema.safeParse(corpo);
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
    const { dry_run: dryRun, permitir_saldo: permitirSaldo, limite, cods } = parsed.data;
    const [produtos, cache] = await Promise.all([
      todas(() => sb.from('sncf_produtos').select('cod_cadastro,sku,codigo_externo').not('cod_cadastro', 'is', null).not('sku', 'is', null).order('cod_cadastro')),
      todas(() => sb.from('bling_produtos_cache').select('sku,bling_produto_id').order('id')),
    ]);
    const alvos = selecionarAlvos(produtos, cache, cods ?? null);
    const itens: Item[] = [];
    if (alvos.length) {
      const { data: cfg, error } = await sb.from('integracoes_config').select('*').eq('sistema', 'bling').maybeSingle();
      if (error || !cfg?.access_token) throw new Error(`Config Bling: ${error?.message ?? 'Bling não conectado'}`);
      const client = makeBlingClient(sb, cfg, await ensureFreshToken(sb, cfg));
      let ultima = 0;
      const ritmo = async () => {
        const espera = THROTTLE_MS - (Date.now() - ultima);
        if (espera > 0) await new Promise((resolve) => setTimeout(resolve, espera));
        if (Date.now() - inicio >= BUDGET_MS) throw new Error('Orçamento de 110 s atingido; execute novamente os restantes');
        ultima = Date.now();
      };
      // deno-lint-ignore no-explicit-any
      const espelhar = async (id: number, resultado: 'excluido' | 'inativado', atual: any) => {
        const agora = new Date().toISOString();
        const produto = resultado === 'excluido'
          ? await sb.from('produtos').delete().eq('bling_id', String(id))
          : await sb.from('produtos').update({ situacao_bling: 'I', ativo: false, detalhe_payload: { ...atual, situacao: 'I' }, updated_at: agora }).eq('bling_id', String(id));
        if (produto.error) throw new Error(`espelho produtos: ${produto.error.message}`);
        const card = resultado === 'excluido'
          ? await sb.from('bling_produtos_cache').delete().eq('bling_produto_id', id)
          : await sb.from('bling_produtos_cache').update({ detalhe_payload: { ...atual, situacao: 'I' }, atualizado_em: agora }).eq('bling_produto_id', id);
        if (card.error) throw new Error(`cache: ${card.error.message}`);
      };
      for (const alvo of alvos.slice(0, limite)) {
        if (Date.now() - inicio >= BUDGET_MS) break;
        itens.push(await removerAlvo(alvo, dryRun, { client, ritmo, espelhar }, permitirSaldo));
      }
    }
    const resumo = {
      sentido: 'remover_duplicado', dry_run: dryRun, permitir_saldo: permitirSaldo, total_alvos: alvos.length, processados: itens.length,
      excluidos: itens.filter((i) => i.resultado === 'excluido').length,
      inativados: itens.filter((i) => i.resultado === 'inativado').length,
      pulados: itens.filter((i) => i.resultado === 'pulado').length,
      erros: itens.filter((i) => i.resultado === 'erro' || i.mensagem?.includes('Falha após')).length,
      restantes: alvos.length - itens.length,
    };
    const { error } = await sb.from('bling_produto_codigo_troca_log').insert({ dry_run: dryRun, resumo, itens });
    if (error) return json({ ok: false, erro: `log: ${error.message}`, ...resumo, itens }, 500);
    return json({ ok: resumo.erros === 0, ...resumo, itens });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});