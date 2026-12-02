// NF-DIRETA-CODIGO-BLING (02/12/2026): inativa (situação I, nunca exclui) os 21 cards vazios CL-JP-…
// criados pelo Bling na NF 001207. Lista fechada; dry_run é o padrão. Só roda depois do reparo:
// a NF 27582304014 não pode mais referenciar nenhum desses cards.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { ensureFreshToken, makeBlingClient } from '../_shared/bling/bling-client.ts';
import { exigirAcao } from '../_shared/permissao-acao.ts';

const IDS = [16743968494, 16743968490, 16743968489, 16743968488, 16743968487, 16743968486, 16743968485, 16743968483, 16743968482, 16743968481, 16743968479, 16743968478, 16743968477, 16743968476, 16743968475, 16743968474, 16743968473, 16743968472, 16743968471, 16743968470, 16743968469];
const NF_ID = 27582304014;
const schema = z.object({ dry_run: z.boolean().default(true), ids: z.array(z.number().int()).optional() }).strict();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ ok: false, erro: 'Use POST' }, 405);
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json({ ok: false, erro: 'Configuração da função ausente.' }, 500);
  const sb = createClient(url, key);
  try {
    const p = await exigirAcao(sb, req.headers.get('Authorization'), 'acao.produto_corrigir_externo', 'inativar cards vazios no Bling');
    if (!p.ok) return json({ ok: false, erro: p.erro }, p.status);
    const parsed = schema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten() }, 400);
    const { dry_run: dryRun } = parsed.data;
    const fora = (parsed.data.ids ?? []).filter((i) => !IDS.includes(i));
    if (fora.length) return json({ ok: false, erro: `Ids fora da lista fechada: ${fora.join(', ')}` }, 400);
    const alvos = parsed.data.ids?.length ? parsed.data.ids : IDS;
    const { data: cfg, error } = await sb.from('integracoes_config').select('*').eq('sistema', 'bling').maybeSingle();
    if (error || !cfg?.access_token) throw new Error(`Config Bling: ${error?.message ?? 'Bling não conectado'}`);
    const client = makeBlingClient(sb, cfg, await ensureFreshToken(sb, cfg));
    // Trava: a NF não pode mais apontar para nenhum card da lista (nem código CL-JP-).
    const nf = (await client.get(`/nfe/${NF_ID}`))?.data;
    if (!nf) throw new Error(`NF ${NF_ID} não lida no Bling — nada foi inativado.`);
    // deno-lint-ignore no-explicit-any
    const presos = (nf.itens ?? []).filter((i: any) => IDS.includes(Number(i?.produto?.id)) || String(i?.codigo ?? '').startsWith('CL-JP-'));
    // deno-lint-ignore no-explicit-any
    if (presos.length) return json({ ok: false, erro: `A NF nº ${nf.numero} ainda referencia ${presos.length} card(s) vazio(s) — rode o reparo antes. Nada foi inativado.`, itens_nf: presos.map((i: any) => ({ codigo: i.codigo, produto_id: i?.produto?.id })) }, 409);
    const itens = [];
    for (const id of alvos) {
      await pausa(400);
      try {
        const atual = (await client.get(`/produtos/${id}`))?.data;
        if (!atual) { itens.push({ id, resultado: 'pulado', motivo: 'card não lido' }); continue; }
        const codigo = String(atual.codigo ?? ''), ncm = String(atual.tributacao?.ncm ?? '').replace(/\D/g, '');
        if (!codigo.startsWith('CL-JP-') || ncm) { itens.push({ id, codigo, ncm, resultado: 'pulado', motivo: 'trava: código não é CL-JP- ou NCM preenchido' }); continue; }
        if (atual.situacao === 'I') { itens.push({ id, codigo, resultado: 'ja_inativo' }); }
        else if (dryRun) { itens.push({ id, codigo, resultado: 'inativaria' }); continue; }
        else { await client.put(`/produtos/${id}`, { ...atual, situacao: 'I' }, { retry: false }); itens.push({ id, codigo, resultado: 'inativado' }); }
        if (!dryRun) {
          const { error: pe } = await sb.from('produtos').update({ ativo: false, situacao_bling: 'I', updated_at: new Date().toISOString() }).eq('bling_id', String(id));
          if (pe) itens[itens.length - 1] = { ...itens[itens.length - 1], aviso: `espelho produtos: ${pe.message}` };
        }
      } catch (e) { itens.push({ id, resultado: 'erro', motivo: msg(e) }); }
    }
    const resumo = { sentido: 'inativar_cards_vazios_nf_001207', dry_run: dryRun, total: alvos.length,
      inativados: itens.filter((i) => i.resultado === 'inativado').length, inativaria: itens.filter((i) => i.resultado === 'inativaria').length,
      ja_inativos: itens.filter((i) => i.resultado === 'ja_inativo').length, pulados: itens.filter((i) => i.resultado === 'pulado').length,
      erros: itens.filter((i) => i.resultado === 'erro').length };
    const { error: le } = await sb.from('bling_produto_codigo_troca_log').insert({ dry_run: dryRun, resumo, itens });
    return json({ ok: resumo.erros === 0 && !le, ...resumo, ...(le ? { aviso: `log: ${le.message}` } : {}), itens });
  } catch (e) { return json({ ok: false, erro: msg(e) }, 500); }
});
