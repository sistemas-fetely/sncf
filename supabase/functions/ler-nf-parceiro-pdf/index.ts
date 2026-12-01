import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { streamChatCompletion, GatewayError } from 'npm:@lovable.dev/ai-gateway';
import type {} from '../_shared/ai-gateway/models.d.ts';
import { PedidoPdf, validarPdf, lerJsonNota, PROMPT_NF } from './leitura.ts';

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405);
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Sessão obrigatória' }, 401);
  const sb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data: auth, error: authError } = await sb.auth.getUser();
    if (authError || !auth.user) return json({ error: 'Sessão inválida' }, 401);
    const { data: permitido, error: permError } = await sb.rpc('usuario_tem_acao', { p_slug: 'acao.consignado_ciclo_fechar' });
    if (permError) throw new Error(permError.message);
    if (permitido !== true) return json({ error: 'Sem permissão (acao.consignado_ciclo_fechar)' }, 403);
    const parsed = PedidoPdf.safeParse(await req.json());
    if (!parsed.success) return json({ error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') }, 400);
    const body = parsed.data;
    try { validarPdf(body.arquivo_base64); } catch (e) { return json({ error: e instanceof Error ? e.message : 'PDF inválido' }, 400); }
    const { data: parceiro, error: pe } = await sb.from('parceiros_comerciais').select('id,cnpj').eq('id', body.parceiro_id).single();
    if (pe || !parceiro) return json({ error: pe?.message ?? 'Parceiro não encontrado' }, 400);
    let raw = '';
    const stream = await streamChatCompletion({ model: 'google/gemini-3.8-flash', messages: [
      { role: 'system', content: PROMPT_NF },
      { role: 'user', content: [{ type: 'file', file: { filename: body.nome_arquivo, file_data: `data:application/pdf;base64,${body.arquivo_base64}` } }, { type: 'text', text: 'Extraia a NF do parceiro conforme o esquema.' }] },
    ] });
    for await (const event of stream) {
      if ('choices' in event) for (const choice of event.choices) {
        if (choice.finish_reason === 'content_filter' || choice.finish_reason === 'error' || choice.finish_reason === 'length') throw new Error('A IA não concluiu a leitura da NF.');
        raw += choice.delta.content ?? '';
      }
    }
    const nota = lerJsonNota(raw);
    if (nota.cnpj_emitente !== String(parceiro.cnpj ?? '').replace(/\D/g, '')) return json({ error: 'CNPJ emitente não corresponde ao parceiro selecionado.' }, 400);
    const { data, error } = await sb.rpc('fn_consignado_nf_parceiro_pdf_gravar', { p_parceiro_id: body.parceiro_id, p_nota: { ...nota, itens: nota.itens.map(i => ({ ...i, cfop: nota.cfop })) } });
    if (error) throw new Error(error.message);
    if (!data?.ok || !data?.id) throw new Error(data?.erro ?? 'O banco não confirmou a NF.');
    return json(data);
  } catch (e) {
    if (e instanceof GatewayError) return json({ error: e.httpStatus === 402 ? 'Créditos de IA esgotados.' : e.httpStatus === 429 ? 'IA sobrecarregada; tente novamente mais tarde.' : `Falha na leitura por IA: ${e.message}` }, e.httpStatus ?? 502);
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
