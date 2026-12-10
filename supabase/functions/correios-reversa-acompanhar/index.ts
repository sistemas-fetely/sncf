// Status real da etiqueta de logística reversa (02/12/2026): as AP do Bling são pré-postagens com logisticaReversa=S.
// Fonte: Correios Pré-postagem v2 (GET /prepostagem/v2/prepostagens?codigoObjeto=…, Bearer de correios_token).
// Sem body: lote de devoluções não finais com rastreio_reverso alfabético e sem recebido_em. Com {codigos}: só esses.
// Grava devolucao.reversa_* ; se Postado, cria/atualiza pedido_rastreamento pelo SRO (lote inclui postadas não recebidas); erro por código não derruba o lote. Não muda a regra DEV-PRZ-SEM-POSTAGEM nem o motor.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { gateCronOuSessao } from "../_shared/gate-cron.ts";
import { rastrearCodigoSRO } from "../_shared/correios-sro.ts";
import { basicCorreios } from "../_shared/correios-auth.ts";

const BASE = "https://api.correios.com.br";
const STATUS_FINAIS = ["encerrada", "cancelada", "retorno_concluido"];
const Body = z.object({ codigos: z.array(z.string().trim().min(9).max(20)).min(1).max(50).optional() });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b, null, 2), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** dataHoraStatusAtual vem sem fuso, em horário de Brasília. */
export function horaBrasilia(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  return /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}-03:00`;
}
/** Postado na pré-postagem (cód. 3 ou texto) → rastrear também no SRO. */
export function estaPostada(st: { reversa_status_cod: number | null; reversa_status: string | null } | null): boolean {
  return !!st && (st.reversa_status_cod === 3 || /^postado/i.test(String(st.reversa_status ?? "").trim()));
}
export function extrairStatus(corpo: any) {
  const it = Array.isArray(corpo?.itens) ? corpo.itens[0] : null;
  if (!it) return null;
  const cod = Number(it.statusAtual);
  return {
    reversa_status_cod: Number.isFinite(cod) ? cod : null,
    reversa_status: it.descStatusAtual ?? null,
    reversa_status_em: horaBrasilia(it.dataHoraStatusAtual),
    reversa_prazo_postagem: typeof it.prazoPostagem === "string" ? it.prazoPostagem.slice(0, 10) : null,
  };
}

async function getToken(sb: any): Promise<string> {
  const { data: c } = await sb.from("correios_token").select("token, expira_em").eq("id", "singleton").maybeSingle();
  if (c && new Date(c.expira_em).getTime() - 5 * 60 * 1000 > Date.now()) return c.token;
  const r = await fetch(`${BASE}/token/v1/autentica/cartaopostagem`, {
    method: "POST",
    headers: { Authorization: "Basic " + (await basicCorreios(sb)), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ numero: Deno.env.get("CORREIOS_CARTAO") }),
  });
  if (!r.ok) throw new Error(`Token Correios (${r.status}): ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  const up = await sb.from("correios_token").upsert({ id: "singleton", token: j.token, expira_em: j.expiraEm, ambiente: Deno.env.get("CORREIOS_AMBIENTE") ?? "producao", atualizado_em: new Date().toISOString() });
  if (up.error) console.warn("[correios-reversa-acompanhar] cache do token:", up.error.message);
  return j.token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const negado = await gateCronOuSessao(req, sb, corsHeaders); if (negado) return negado;
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten().fieldErrors }, 400);
    let q = sb.from("devolucao").select("id, rastreio_reverso").not("rastreio_reverso", "is", null);
    if (parsed.data.codigos) q = q.in("rastreio_reverso", parsed.data.codigos.map((c) => c.toUpperCase()));
    else q = q.is("recebido_em", null).not("status", "in", `(${STATUS_FINAIS.join(",")})`).filter("rastreio_reverso", "match", "^[A-Za-z]");
    const alvos = await q.limit(500);
    if (alvos.error) throw new Error(`devolucao: ${alvos.error.message}`);
    const token = (alvos.data ?? []).length ? await getToken(sb) : "";
    const resultados: any[] = [];
    const tokenSro: { token?: string } = { token: token || undefined };
    for (const d of alvos.data ?? []) {
      const codigo = String(d.rastreio_reverso).trim().toUpperCase();
      try {
        const r = await fetch(`${BASE}/prepostagem/v2/prepostagens?codigoObjeto=${encodeURIComponent(codigo)}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
        const texto = await r.text();
        if (!r.ok) throw new Error(`HTTP ${r.status}: ${texto.slice(0, 300)}`);
        const st = extrairStatus(JSON.parse(texto));
        const agora = new Date().toISOString();
        const up = await sb.from("devolucao").update(st ? { ...st, reversa_consultado_em: agora } : { reversa_consultado_em: agora }).eq("id", d.id);
        if (up.error) throw new Error(`gravar: ${up.error.message}`);
        let sro: unknown = undefined;
        if (estaPostada(st)) {
          // Linha sem pedido_id: o rastreio é da devolução, não reabre/avança o pedido original.
          const ins = await sb.from("pedido_rastreamento").upsert({ codigo_rastreio: codigo, servico: "reversa" }, { onConflict: "codigo_rastreio", ignoreDuplicates: true });
          sro = ins.error ? { ok: false, erro: `pedido_rastreamento: ${ins.error.message}` } : await rastrearCodigoSRO(sb as any, codigo, tokenSro);
        }
        resultados.push({ codigo, devolucao_id: d.id, resultado: st ? "atualizado" : "sem_prepostagem", ...(st ?? {}), ...(sro ? { sro } : {}) });
      } catch (e) {
        resultados.push({ codigo, devolucao_id: d.id, resultado: "erro", erro: e instanceof Error ? e.message : String(e) });
      }
    }
    const resumo = { total: resultados.length, atualizados: resultados.filter((r) => r.resultado === "atualizado").length, erros: resultados.filter((r) => r.resultado === "erro").length };
    return json({ ok: true, resumo, resultados });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
