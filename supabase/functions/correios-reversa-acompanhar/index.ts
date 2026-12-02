// DIAGNÓSTICO (01/12/2026): consulta o Web Service de Logística Reversa dos Correios (SOAP acompanharPedido)
// para autorizações de postagem (AP…BR) e devolve a resposta bruta. NÃO grava nada.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";

const URL_WS = "https://cws.correios.com.br/logisticaReversaWS/logisticaReversaService/logisticaReversaWS";
const CNPJ = "63591078000148";
const Body = z.object({ codigos: z.array(z.string().trim().min(9).max(20)).min(1).max(20) });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b, null, 2), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

export function numeroPedido(codigo: string): string | null {
  const m = /^[A-Z]{2}(\d{9})[A-Z]{2}$/i.exec(codigo.trim()) ?? /^(\d{9})$/.exec(codigo.trim());
  return m ? m[1] : null;
}

export function envelope(codAdministrativo: string, numero: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.logisticareversa.correios.com.br/">
  <soapenv:Header/>
  <soapenv:Body>
    <ser:acompanharPedido>
      <codAdministrativo>${codAdministrativo}</codAdministrativo>
      <tipoBusca>H</tipoBusca>
      <tipoSolicitacao>A</tipoSolicitacao>
      <numeroPedido>${numero}</numeroPedido>
    </ser:acompanharPedido>
  </soapenv:Body>
</soapenv:Envelope>`;
}

async function obterCodAdministrativo(sb: ReturnType<typeof createClient>) {
  const direto = Deno.env.get("CORREIOS_COD_ADMINISTRATIVO");
  if (direto) return { cod: direto, fonte: "secret CORREIOS_COD_ADMINISTRATIVO", meu_contrato: null };
  const t = await sb.from("correios_token").select("token,expira_em").eq("id", "singleton").maybeSingle();
  if (t.error || !t.data) return { cod: null, fonte: "sem token em correios_token", meu_contrato: t.error?.message ?? null };
  const r = await fetch(`https://api.correios.com.br/meucontrato/v1/empresas/${CNPJ}/contratos?status=ATIVO&vigente=S`, { headers: { Authorization: `Bearer ${t.data.token}`, Accept: "application/json" } });
  const texto = await r.text();
  console.log("[correios-reversa-acompanhar] meucontrato", r.status, texto.slice(0, 3000));
  let cod: string | null = null;
  try {
    const achar = (v: unknown): string | null => {
      if (!v || typeof v !== "object") return null;
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (/codigo.?administrativo|codAdministrativo/i.test(k) && (typeof x === "string" || typeof x === "number")) return String(x);
        const sub = achar(x); if (sub) return sub;
      }
      return null;
    };
    cod = achar(JSON.parse(texto));
  } catch { /* corpo não-JSON: segue sem código */ }
  return { cod, fonte: "API Meu Contrato", meu_contrato: { http_status: r.status, token_expira_em: t.data.expira_em, corpo: texto.slice(0, 3000) } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const negado = await gateCronOuSessao(req, sb, corsHeaders); if (negado) return negado;
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten().fieldErrors }, 400);
    const id = Deno.env.get("CORREIOS_ID"), senha = Deno.env.get("CORREIOS_SENHA_API");
    if (!id || !senha) return json({ ok: false, erro: "CORREIOS_ID/CORREIOS_SENHA_API ausentes." }, 500);
    const adm = await obterCodAdministrativo(sb);
    const resultados = [];
    for (const codigo of parsed.data.codigos) {
      const numero = numeroPedido(codigo);
      if (!numero) { resultados.push({ codigo, erro: "Código não é AP + 9 dígitos + BR." }); continue; }
      if (!adm.cod) { resultados.push({ codigo, numeroPedido: numero, erro: "codAdministrativo não obtido; veja meu_contrato." }); continue; }
      try {
        const r = await fetch(URL_WS, { method: "POST", headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "", Authorization: "Basic " + btoa(`${id}:${senha}`) }, body: envelope(adm.cod, numero) });
        const corpo = await r.text();
        resultados.push({ codigo, numeroPedido: numero, http_status: r.status, codAdministrativo: adm.cod, corpo: corpo.slice(0, 3000) });
      } catch (e) {
        resultados.push({ codigo, numeroPedido: numero, codAdministrativo: adm.cod, erro: e instanceof Error ? e.message : String(e) });
      }
    }
    return json({ ok: true, gravou: false, codAdministrativo: { valor: adm.cod, fonte: adm.fonte }, meu_contrato: adm.meu_contrato, resultados });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
