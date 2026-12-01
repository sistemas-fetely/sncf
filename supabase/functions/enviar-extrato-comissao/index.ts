// Envia o extrato mensal de comissão fechado ao representante (Lei 4.886/1965),
// pedindo a NF de serviço (ou RPA) com link pessoal para o portal.
// Aceita { extrato_ids: [...] } (lote) ou { extrato_id } (compatibilidade).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { z } from 'npm:zod@3'
import { authenticateCronRequest } from '../_shared/cron-auth.ts'
import { exigirAcao } from '../_shared/permissao-acao.ts'
import { podeLembrar, validadeLinkLembrete } from './lembrete.ts'
import { RESEND_FROM_ADDRESS, sendResendEmail } from '../_shared/resend-send.ts'
import { assunto, diaMes, montarHtml } from './email.ts'
import { chaveIdempotenciaResend } from '../_shared/resend-idempotencia.ts'

const TEMPLATE_NAME = 'extrato-comissao'
// Mesma URL de entrada do link mágico (portal-representante/index.ts).
const PORTAL_URL = 'https://sncf.lovable.app/portal'
const Body = z.object({ extrato_ids: z.array(z.string().uuid()).min(1).max(200).optional(), extrato_id: z.string().uuid().optional(), force: z.boolean().default(false), cobranca: z.boolean().default(false), automatico: z.boolean().default(false) }).strict()

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405)
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return json({ error: 'Infra: SUPABASE_URL/SERVICE_ROLE_KEY ausentes' }, 500)
  const supabase = createClient(url, key)

  const cron = authenticateCronRequest(req) === null
  let userId: string | null = null
  if (!cron) {
    const gate = await exigirAcao(supabase, req.headers.get('Authorization'), 'acao.pagar_comunicar', 'enviar extrato de comissão')
    if (!gate.ok) return json({ error: gate.erro }, gate.status)
    userId = gate.userId
  }
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: parsed.error.flatten() }, 400)
  const corpo = parsed.data
  if (corpo.automatico && !cron) return json({ error: 'Execução automática exige autenticação do agendamento.' }, 403)
  let ids = corpo.extrato_ids ?? (corpo.extrato_id ? [corpo.extrato_id] : [])
  if (corpo.automatico) {
    if (!corpo.cobranca || !corpo.force) return json({ error: 'Lembrete automático exige cobranca=true e force=true.' }, 400)
    // Filtrar elegibilidade antes do limite de envio evita que 200 lembretes recentes escondam os seguintes.
    ids = []
    for (let inicio = 0; ids.length < 200; inicio += 200) {
      const { data, error } = await supabase.from('vw_fila_comissao_representante').select('extrato_id,fase,prazo').order('prazo').order('extrato_id').range(inicio, inicio + 199)
      if (error) return json({ error: error.message }, 500)
      if (!data?.length) break
      const { data: extratos, error: ee } = await supabase.from('comissao_extrato').select('id,ultimo_lembrete_em,enviado_em').in('id', data.map(e => e.extrato_id))
      if (ee) return json({ error: ee.message }, 500)
      const ultimos = new Map((extratos ?? []).map(e => [e.id, e]))
      ids.push(...data.filter(e => { const extrato = ultimos.get(e.extrato_id); return extrato && podeLembrar({ ...e, ultimo_lembrete_em: extrato.ultimo_lembrete_em, enviado_em: extrato.enviado_em }); }).map(e => e.extrato_id))
      if (data.length < 200) break
    }
    ids = ids.slice(0, 200)
  }
  const unicos = [...new Set(ids)]
  if (unicos.length === 0) return corpo.automatico ? json({ ok: true, enviados: 0, falhas: [], ignorados: [] }) : json({ error: 'Informe extrato_ids (lista) ou extrato_id' }, 400)

  const { data: apiKey, error: vaultErr } = await supabase.rpc('get_vault_secret', { p_name: 'RESEND_API_KEY' })
  if (vaultErr || !apiKey) return json({ error: `Vault: ${vaultErr?.message || 'RESEND_API_KEY ausente'}` }, 500)

  let enviados = 0
  const falhas: Array<{ extrato_id: string; representante: string | null; erro: string }> = []
  const ignorados: Array<{ extrato_id: string; representante: string | null; motivo: string }> = []

  for (const extratoId of unicos) {
    let representante: string | null = null
    try {
      const { data: e, error } = await supabase.from('comissao_extrato').select('*').eq('id', extratoId).maybeSingle()
      if (error) throw new Error(`Leitura do extrato: ${error.message}`)
      if (!e) throw new Error('Extrato inexistente')
      if (corpo.cobranca) {
        const { data: fila, error: fe } = await supabase.from('vw_comissao_fila').select('fase,prazo').eq('extrato_id', extratoId).maybeSingle()
        if (fe) throw fe
        if (!fila || !podeLembrar({ ...fila, ultimo_lembrete_em: e.ultimo_lembrete_em, enviado_em: e.enviado_em })) {
          ignorados.push({ extrato_id: extratoId, representante, motivo: 'Lembrete não devido: documento já recebido, prazo não vencido ou último lembrete há menos de 7 dias.' })
          continue
        }
      }
      const { data: v, error: ve } = await supabase.from('vendedores').select('nome_exibicao,email_contato').eq('id', e.vendedor_id).maybeSingle()
      if (ve) throw new Error(`Leitura do representante: ${ve.message}`)
      representante = v?.nome_exibicao ?? null

      if (Number(e.valor_total ?? 0) === 0) {
        ignorados.push({ extrato_id: extratoId, representante, motivo: 'ignorado: extrato zerado' })
        continue
      }
      const email = (v?.email_contato ?? '').trim()
      if (!email || !email.includes('@')) throw new Error(`Representante ${representante ?? e.vendedor_id} sem e-mail de contato cadastrado`)

      const { data: emitido, error: emErr } = await supabase.rpc('fn_portal_link_extrato_emitir', { p_extrato_id: extratoId })
      if (emErr) throw new Error(`fn_portal_link_extrato_emitir: ${emErr.message}`)
      const linkToken = (emitido as any)?.token
      if (!linkToken) throw new Error('fn_portal_link_extrato_emitir não devolveu token')
      const link = `${PORTAL_URL}?t=${encodeURIComponent(linkToken)}`
      let expiraRaw = (emitido as any)?.expira_em
      if (corpo.cobranca) {
        const validade = validadeLinkLembrete(String(expiraRaw))
        // Renova apenas a sessão acabada de emitir; nenhuma sessão antiga ou extrato é modificado.
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(linkToken))
        const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        const { data: renovado, error: re } = await supabase.from('portal_sessao').update({ expira_em: validade }).eq('extrato_id', extratoId).eq('token_hash', hash).select('id')
        if (re || renovado?.length !== 1) throw new Error(`Falha ao renovar o link do lembrete: ${re?.message ?? 'sessão não confirmada'}`)
        expiraRaw = validade
      }
      const expira = expiraRaw ? diaMes(new Date(expiraRaw).toISOString()) : diaMes(e.pagar_ate)

      const html = montarHtml(v?.nome_exibicao ?? 'representante', e, link, expira, new Date().getFullYear(), corpo.cobranca)
      const subject = assunto(e, corpo.cobranca)
      const messageId = crypto.randomUUID()
      const meta = { extrato_id: extratoId, por: userId, cobranca: corpo.cobranca, habilitou_portal: (emitido as any)?.habilitou_portal ?? null }
      const enfileiradoEm = new Date().toISOString()
      const { error: pendingError } = await supabase.from('email_send_log').insert({ message_id: messageId, template_name: TEMPLATE_NAME, recipient_email: email, status: 'pending', metadata: meta })
      if (pendingError) throw new Error(`Falha ao registrar o envio: ${pendingError.message}`)
      try {
        await sendResendEmail({ apiKey: apiKey as string, from: RESEND_FROM_ADDRESS, to: email, subject, html, idempotencyKey: await chaveIdempotenciaResend(`${corpo.cobranca ? 'comissao-lembrete' : 'comissao-extrato'}-${extratoId}`, subject, enfileiradoEm) })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        const { error: failedError } = await supabase.from('email_send_log').insert({ message_id: messageId, template_name: TEMPLATE_NAME, recipient_email: email, status: 'failed', error_message: msg, metadata: meta })
        if (failedError) throw new Error(`Resend: ${msg} · Falha ao registrar: ${failedError.message}`)
        throw new Error(`Resend: ${msg}`)
      }
      const { error: sentError } = await supabase.from('email_send_log').insert({ message_id: messageId, template_name: TEMPLATE_NAME, recipient_email: email, status: 'sent', metadata: meta })
      if (sentError) throw new Error(`E-mail enviado, mas falha no registro: ${sentError.message}`)

      const agora = new Date().toISOString()
      const { error: upErr } = await supabase.from('comissao_extrato').update(corpo.cobranca ? { ultimo_lembrete_em: agora } : { enviado_em: agora, enviado_para: email }).eq('id', extratoId)
      if (upErr) throw new Error(`E-mail enviado, mas falhou ao registrar o envio no extrato: ${upErr.message}`)
      enviados++
      console.log('[enviar-extrato-comissao] ok', extratoId, email)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[enviar-extrato-comissao]', extratoId, msg)
      falhas.push({ extrato_id: extratoId, representante, erro: msg })
    }
  }

  return json({ ok: falhas.length === 0, enviados, falhas, ignorados })
})
