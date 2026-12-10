// Tests Correios CWS credentials (Vault first, env reserve): clears the token cache and mints a new one.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { credenciaisCorreios } from "../_shared/correios-auth.ts";

const AMBIENTE = (Deno.env.get("CORREIOS_AMBIENTE") ?? "PRODUCAO").toUpperCase();
const BASE_URL = AMBIENTE === "HOMOLOGACAO" ? "https://apihom.correios.com.br" : "https://api.correios.com.br";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const inicio = Date.now();
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ ok: false, mensagem: "Não autenticado" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: claims, error: eClaims } = await user.auth.getClaims(auth.slice(7));
  if (eClaims || !claims?.claims?.sub) return json({ ok: false, mensagem: "Não autenticado" }, 401);
  const { data: pode, error: ePode } = await user.rpc("usuario_tem_acao", { p_slug: "acao.credenciais_integracao.gravar" });
  if (ePode) return json({ ok: false, mensagem: `Permissão: ${ePode.message}` }, 500);
  if (!pode) return json({ ok: false, mensagem: "Sem permissão para testar credenciais" }, 403);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const log = async (status: "sucesso" | "erro", detalhes: string) => {
    const { error } = await admin.from("integracoes_sync_log").insert({
      sistema: "correios", tipo: "teste_conexao", status, detalhes,
      iniciado_por: claims.claims.sub, duracao_ms: Date.now() - inicio,
      registros_atualizados: status === "sucesso" ? 1 : 0, registros_erro: status === "erro" ? 1 : 0,
    });
    if (error) console.warn("[correios-teste-conexao] log:", error.message);
  };

  try {
    const cred = await credenciaisCorreios(admin);
    if (!cred.id || !cred.senha) {
      const mensagem = "Credencial Correios ausente no cofre e na reserva";
      await log("erro", mensagem);
      return json({ ok: false, mensagem, origem: cred.origem, ambiente: AMBIENTE });
    }
    const del = await admin.from("correios_token").delete().neq("id", "");
    if (del.error) throw new Error(`limpar cache: ${del.error.message}`);

    const resp = await fetch(`${BASE_URL}/token/v1/autentica/cartaopostagem`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${cred.id}:${cred.senha}`)}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ numero: Deno.env.get("CORREIOS_CARTAO") }),
    });
    const texto = await resp.text();
    if (!resp.ok) {
      const mensagem = `Correios recusou (${resp.status}): ${texto.slice(0, 500)}`.replaceAll(cred.senha, "[omitido]");
      await log("erro", `origem ${cred.origem} · ${mensagem}`);
      return json({ ok: false, mensagem, origem: cred.origem, ambiente: AMBIENTE });
    }
    const j = JSON.parse(texto);
    const up = await admin.from("correios_token").upsert({
      id: "singleton", token: j.token, expira_em: j.expiraEm, ambiente: AMBIENTE, atualizado_em: new Date().toISOString(),
    });
    if (up.error) throw new Error(`gravar cache: ${up.error.message}`);
    const mensagem = `Conectado aos Correios (${AMBIENTE}) com credencial do ${cred.origem}`;
    await log("sucesso", `${mensagem} · token expira ${j.expiraEm}`);
    return json({ ok: true, mensagem, origem: cred.origem, expira_em: j.expiraEm, ambiente: AMBIENTE });
  } catch (e) {
    const mensagem = (e as Error).message;
    await log("erro", mensagem);
    return json({ ok: false, mensagem, ambiente: AMBIENTE });
  }
});
