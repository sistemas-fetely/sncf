// Refreshes mv_conciliacao_fila for a signed-in user (button "Atualizar agora" or a screen that finds the fila pending).
// Runs as service_role because the 8s statement timeout of `authenticated` is shorter than the refresh.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";

const Body = z.object({ forcar: z.boolean().default(false) });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ ok: false, erro: "Não autorizado" }, 401);
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const u = await sb.auth.getUser(auth.slice(7));
    if (u.error || !u.data.user) return json({ ok: false, erro: "Sessão inválida" }, 401);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ ok: false, erro: parsed.error.flatten().fieldErrors }, 400);
    const r = await sb.rpc("fn_conciliacao_fila_refresh", { p_origem: parsed.data.forcar ? "manual" : "tela_pendente", p_esperar: true, p_so_se_pendente: !parsed.data.forcar });
    if (r.error) return json({ ok: false, erro: r.error.message }, 500);
    return json(r.data);
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
