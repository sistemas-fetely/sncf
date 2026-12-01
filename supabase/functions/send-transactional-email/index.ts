// v5 — envio unificado via _shared/resend-send.ts
import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { createClient } from 'npm:@supabase/supabase-js@2'
import QRCode from 'npm:qrcode'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import { RESEND_FROM_ADDRESS, sendResendEmail } from '../_shared/resend-send.ts'
import { ehCodigoPix } from '../_shared/pix-cobranca.ts'
import { chaveDoEnvio } from './idempotencia.ts'


const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
}

function generateToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!supabaseUrl || !supabaseServiceKey) {
    return new Response(JSON.stringify({ error: 'Server configuration error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: corsHeaders,
    })
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey)
  const token = authHeader.replace('Bearer ', '')
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token)
  if (userError || !userData?.user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: corsHeaders,
    })
  }

  let templateName: string
  let recipientEmail: string
  let idempotencyKey: string
  let messageId: string
  let templateData: Record<string, any> = {}
  let emailMetadata: Record<string, any> | null = null
  let attachments: Array<{ filename: string; content: string }> = []
  let cc: string[] = []
  try {
    const body = await req.json()
    templateName = body.templateName || body.template_name
    recipientEmail = body.recipientEmail || body.recipient_email
    messageId = crypto.randomUUID()
    idempotencyKey = body.idempotencyKey || body.idempotency_key || messageId
    if (body.templateData && typeof body.templateData === 'object') templateData = body.templateData
    if (body.metadata && typeof body.metadata === 'object') emailMetadata = body.metadata
    if (Array.isArray(body.cc) && body.cc.length > 0) {
      cc = body.cc.filter((e: any) => typeof e === 'string' && e.includes('@'))
    }
    if (Array.isArray(body.attachments)) {
      attachments = body.attachments.filter((a: any) =>
        a && typeof a.filename === 'string' && typeof a.content === 'string'
      )
    }
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  if (!templateName) {
    return new Response(JSON.stringify({ error: 'templateName is required' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const template = TEMPLATES[templateName]
  if (!template) {
    return new Response(
      JSON.stringify({ error: `Template '${templateName}' not found` }),
      { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }

  const effectiveRecipient = template.to || recipientEmail
  if (!effectiveRecipient) {
    return new Response(JSON.stringify({ error: 'recipientEmail is required' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  // AUTORIZACAO-POR-MODELO: o banco decide quem pode disparar cada template.
  // FAIL-CLOSED: erro ao avaliar NEGA (500, nada enviado). 'recusado'/'sem_regra'
  // devolve 403 com registro blocked. 'recusaria' (modo sombra) segue o envio.
  let autorizacao: string | null = null
  {
    const { data: aut, error: autErr } = await supabaseAdmin.rpc('fn_email_pode_enviar', {
      p_template: templateName,
      p_user_id: userData.user.id,
    })
    if (autErr) {
      const msg = `Falha ao verificar autorização: ${autErr.message}`
      console.error('[send-transactional-email] autorizacao', msg)
      await supabaseAdmin.from('email_send_log').insert({
        message_id: messageId, template_name: templateName,
        recipient_email: effectiveRecipient, status: 'failed', metadata: emailMetadata,
        enviado_por: userData.user.id,
        error_message: msg,
      })
      return new Response(JSON.stringify({ error: msg }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }
    autorizacao = (aut as any)?.autorizacao ?? null
    if (autorizacao === 'recusado' || autorizacao === 'sem_regra') {
      await supabaseAdmin.from('email_send_log').insert({
        message_id: messageId, template_name: templateName,
        recipient_email: effectiveRecipient, status: 'blocked', metadata: emailMetadata,
        enviado_por: userData.user.id, autorizacao,
        error_message: 'Sem permissão para enviar este modelo',
      })
      return new Response(
        JSON.stringify({ error: `Sem permissão para enviar o e-mail "${templateName}".` }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  // Suppression check
  const { data: suppressed, error: suppressionError } = await supabase
    .from('suppressed_emails')
    .select('id')
    .eq('email', effectiveRecipient.toLowerCase())
    .maybeSingle()

  if (suppressionError) {
    return new Response(JSON.stringify({ error: 'Failed to verify suppression' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  if (suppressed) {
    await supabase.from('email_send_log').insert({
      message_id: messageId, template_name: templateName,
      recipient_email: effectiveRecipient, status: 'suppressed', metadata: emailMetadata,
      enviado_por: userData.user.id, autorizacao,
    })
    return new Response(
      JSON.stringify({ success: false, reason: 'email_suppressed' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }

  // Get/create unsubscribe token
  const normalizedEmail = effectiveRecipient.toLowerCase()
  let unsubscribeToken: string

  const { data: existingToken } = await supabase
    .from('email_unsubscribe_tokens')
    .select('token, used_at')
    .eq('email', normalizedEmail)
    .maybeSingle()

  if (existingToken && !existingToken.used_at) {
    unsubscribeToken = existingToken.token
  } else if (!existingToken) {
    unsubscribeToken = generateToken()
    await supabase.from('email_unsubscribe_tokens').upsert(
      { token: unsubscribeToken, email: normalizedEmail },
      { onConflict: 'email', ignoreDuplicates: true },
    )
    const { data: stored } = await supabase
      .from('email_unsubscribe_tokens')
      .select('token').eq('email', normalizedEmail).maybeSingle()
    if (stored?.token) unsubscribeToken = stored.token
  } else {
    return new Response(
      JSON.stringify({ success: false, reason: 'email_suppressed' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }

  // Fetch Resend API key from vault (Doutrina #77)
  const { data: resendApiKey, error: vaultError } = await supabase
    .rpc('get_vault_secret', { p_name: 'RESEND_API_KEY' })

  if (vaultError || !resendApiKey) {
    console.error('Failed to retrieve RESEND_API_KEY from vault', vaultError)
    await supabase.from('email_send_log').insert({
      message_id: messageId, template_name: templateName,
      recipient_email: effectiveRecipient, status: 'failed', metadata: emailMetadata,
      enviado_por: userData.user.id, autorizacao,
      error_message: `Vault error: ${vaultError?.message || 'RESEND_API_KEY not found in vault'}`,
    })
    return new Response(
      JSON.stringify({ error: 'Resend credential not configured' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }

  // Gera QR code PIX se aplicável
  const tipoPag = (templateData.tipo_pagamento ?? '').toString().toLowerCase()
  if (tipoPag === 'pix' && ehCodigoPix(templateData.link_pagamento)) {
    try {
      const qrDataUrl: string = await QRCode.toDataURL(templateData.link_pagamento, {
        margin: 2,
        width: 200,
        color: { dark: '#2d5a27', light: '#ffffff' },
      })
      templateData.qr_code_pix = qrDataUrl
    } catch (_e) {
      // QR não-crítico: segue sem ele
    }
  }

  // Render templates
  const html = await renderAsync(React.createElement(template.component, templateData))
  const plainText = await renderAsync(
    React.createElement(template.component, templateData), { plainText: true },
  )
  const resolvedSubject = typeof template.subject === 'function'
    ? template.subject(templateData)
    : template.subject

  // Append simple unsubscribe footer
  const unsubscribeUrl = `${supabaseUrl}/functions/v1/handle-email-unsubscribe?token=${unsubscribeToken}`
  const htmlWithFooter = html + `<hr/><p style="font-size:12px;color:#888;text-align:center;font-family:Arial,sans-serif;">Para deixar de receber estes e-mails, <a href="${unsubscribeUrl}">clique aqui</a>.</p>`
  const textWithFooter = plainText + `\n\nPara deixar de receber: ${unsubscribeUrl}`

  // Log pending
  const enfileiradoEm = new Date().toISOString()
  idempotencyKey = await chaveDoEnvio(templateName, idempotencyKey, resolvedSubject, enfileiradoEm)
  await supabase.from('email_send_log').insert({
    message_id: messageId, template_name: templateName,
    recipient_email: effectiveRecipient, status: 'pending', metadata: emailMetadata,
    enviado_por: userData.user.id, autorizacao,
  })

  // Send via o único ponto de envio do sistema (_shared/resend-send.ts)
  try {
    let respJson: any
    try {
      respJson = await sendResendEmail({
        apiKey: resendApiKey as string,
        from: RESEND_FROM_ADDRESS,
        to: effectiveRecipient,
        subject: resolvedSubject,
        html: htmlWithFooter,
        text: textWithFooter,
        idempotencyKey,
        unsubscribeUrl,
        ...(cc.length > 0 && { cc }),
        ...(attachments.length > 0 && { attachments }),
      })
    } catch (sendErr) {
      const sendMsg = sendErr instanceof Error ? sendErr.message : String(sendErr)

      // 409 invalid_idempotent_request NÃO é falha de canal: é o Resend dizendo
      // "esse e-mail já foi enviado com esta chave". Gravar como 'failed' fazia
      // lastro_envio concluir que o canal estava quebrado e mandava o operador
      // reenviar algo que o cliente já recebeu.
      const ehDuplicado =
        sendMsg.includes('invalid_idempotent_request') || sendMsg.startsWith('Resend 409')

      if (ehDuplicado) {
        console.warn('Resend duplicate blocked', idempotencyKey)
        await supabase.from('email_send_log').insert({
          message_id: messageId, template_name: templateName,
          recipient_email: effectiveRecipient, status: 'duplicado', metadata: emailMetadata,
          enviado_por: userData.user.id, autorizacao,
          error_message: sendMsg,
        })
        return new Response(
          JSON.stringify({ success: true, duplicate: true, messageId }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        )
      }

      console.error('Resend send failed', sendMsg)
      await supabase.from('email_send_log').insert({
        message_id: messageId, template_name: templateName,
        recipient_email: effectiveRecipient, status: 'failed', metadata: emailMetadata,
        enviado_por: userData.user.id, autorizacao,
        error_message: sendMsg,
      })
      return new Response(
        JSON.stringify({ error: 'Failed to send email', details: sendMsg }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    await supabase.from('email_send_log').insert({
      message_id: messageId, template_name: templateName,
      recipient_email: effectiveRecipient, status: 'sent', metadata: emailMetadata,
      enviado_por: userData.user.id, autorizacao,
    })

    return new Response(
      JSON.stringify({ success: true, messageId: respJson?.id ?? messageId }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Resend send exception', msg)
    await supabase.from('email_send_log').insert({
      message_id: messageId, template_name: templateName,
      recipient_email: effectiveRecipient, status: 'failed', metadata: emailMetadata,
      enviado_por: userData.user.id, autorizacao,
      error_message: msg,
    })
    return new Response(JSON.stringify({ error: msg }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
