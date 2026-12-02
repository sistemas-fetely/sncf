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

const CONTRATO = Deno.env.get("CORREIOS_CONTRATO") || "9912751570";
const corte = (t: string) => t.slice(0, 1500);
const achar = (v: unknown): string | null => {
  if (!v || typeof v !== "object") return null;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (/codigo.?administrativo|cod.?administrativo|codAdm/i.test(k) && (typeof x === "string" || typeof x === "number") && String(x).trim()) return String(x).trim();
    const sub = achar(x); if (sub) return sub;
  }
  return null;
};
const digitos = (x: unknown) => String(x ?? "").replace(/\D/g, "").replace(/^0+/, "");
/** Objeto (cartão) que tem algum valor igual ao número do cartão. */
const acharCartao = (v: unknown, numero: string): Record<string, unknown> | null => {
  if (!v || typeof v !== "object") return null;
  if (!Array.isArray(v) && Object.values(v as Record<string, unknown>).some((x) => (typeof x === "string" || typeof x === "number") && digitos(x) === numero)) return v as Record<string, unknown>;
  for (const x of Object.values(v as Record<string, unknown>)) { const s = acharCartao(x, numero); if (s) return s; }
  return null;
};
const semToken = (v: unknown): unknown => Array.isArray(v) ? v.map(semToken) : v && typeof v === "object"
  ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !/token/i.test(k)).map(([k, x]) => [k, semToken(x)])) : v;

async function obterCodAdministrativo(sb: any, id: string, senha: string) {
  const tentativas: Record<string, unknown>[] = [];
  const direto = Deno.env.get("CORREIOS_COD_ADMINISTRATIVO");
  tentativas.push({ passo: 1, fonte: "secret CORREIOS_COD_ADMINISTRATIVO", presente: !!direto });
  if (direto) return { cod: direto, fonte: "secret CORREIOS_COD_ADMINISTRATIVO", tentativas };
  const cartao = Deno.env.get("CORREIOS_CARTAO");
  const numCartao = digitos(cartao);
  // 2) Meu Contrato › cartões do contrato
  const t = await sb.from("correios_token").select("token,expira_em").eq("id", "singleton").maybeSingle();
  if (t.error || !t.data) tentativas.push({ passo: 2, fonte: "meucontrato cartoes", erro: t.error?.message ?? "sem token em correios_token" });
  else {
    try {
      const r = await fetch(`https://api.correios.com.br/meucontrato/v1/empresas/${CNPJ}/contratos/${CONTRATO}/cartoes`, { headers: { Authorization: `Bearer ${t.data.token}`, Accept: "application/json" } });
      const texto = await r.text();
      console.log("[correios-reversa-acompanhar] cartoes", r.status, corte(texto));
      let cod: string | null = null;
      try { const j = JSON.parse(texto); const c = numCartao ? acharCartao(j, numCartao) : null; cod = c ? achar(c) : null; } catch { /* não-JSON */ }
      tentativas.push({ passo: 2, fonte: "meucontrato cartoes", http_status: r.status, cartao_secret_presente: !!cartao, token_expira_em: t.data.expira_em, achou: cod, corpo: corte(texto) });
      if (cod) return { cod, fonte: "API Meu Contrato (cartões)", tentativas };
    } catch (e) { tentativas.push({ passo: 2, fonte: "meucontrato cartoes", erro: e instanceof Error ? e.message : String(e) }); }
  }
  // 3) Token por cartão de postagem: inspecionar cartaoPostagem (sem devolver o token)
  if (!cartao) { tentativas.push({ passo: 3, fonte: "token cartaopostagem", erro: "secret CORREIOS_CARTAO ausente" }); return { cod: null, fonte: null, tentativas }; }
  try {
    const r = await fetch("https://api.correios.com.br/token/v1/autentica/cartaopostagem", { method: "POST", headers: { Authorization: "Basic " + btoa(`${id}:${senha}`), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ numero: cartao }) });
    const texto = await r.text();
    let corpo = corte(texto), cod: string | null = null;
    try { const j = JSON.parse(texto); const limpo = semToken(j) as any; corpo = corte(JSON.stringify(limpo)); cod = achar(limpo?.cartaoPostagem ?? limpo); } catch { corpo = r.ok ? "(corpo não-JSON omitido)" : corpo; }
    console.log("[correios-reversa-acompanhar] cartaopostagem", r.status, corpo);
    tentativas.push({ passo: 3, fonte: "token cartaopostagem", http_status: r.status, achou: cod, corpo });
    if (cod) return { cod, fonte: "token cartaopostagem (cartaoPostagem)", tentativas };
  } catch (e) { tentativas.push({ passo: 3, fonte: "token cartaopostagem", erro: e instanceof Error ? e.message : String(e) }); }
  return { cod: null, fonte: null, tentativas };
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
    const adm = await obterCodAdministrativo(sb, id, senha);
    const resultados = [];
    for (const codigo of parsed.data.codigos) {
      const numero = numeroPedido(codigo);
      if (!numero) { resultados.push({ codigo, erro: "Código não é AP + 9 dígitos + BR." }); continue; }
      if (!adm.cod) { resultados.push({ codigo, numeroPedido: numero, erro: "codAdministrativo não obtido; veja tentativas." }); continue; }
      try {
        const r = await fetch(URL_WS, { method: "POST", headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "", Authorization: "Basic " + btoa(`${id}:${senha}`) }, body: envelope(adm.cod, numero) });
        const corpo = await r.text();
        resultados.push({ codigo, numeroPedido: numero, http_status: r.status, codAdministrativo: adm.cod, corpo: corpo.slice(0, 3000) });
      } catch (e) {
        resultados.push({ codigo, numeroPedido: numero, codAdministrativo: adm.cod, erro: e instanceof Error ? e.message : String(e) });
      }
    }
    return json({ ok: true, gravou: false, codAdministrativo: { valor: adm.cod, fonte: adm.fonte }, tentativas: adm.tentativas, resultados });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
