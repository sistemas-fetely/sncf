import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { basicCorreios } from "../_shared/correios-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const AMBIENTE = (Deno.env.get("CORREIOS_AMBIENTE") ?? "PRODUCAO").toUpperCase();
const BASE_URL =
  AMBIENTE === "HOMOLOGACAO"
    ? "https://apihom.correios.com.br"
    : "https://api.correios.com.br";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

async function getToken(): Promise<string> {
  const { data: cached } = await supabase
    .from("correios_token")
    .select("token, expira_em")
    .eq("id", "singleton")
    .maybeSingle();

  const bufferMs = 5 * 60 * 1000;
  if (cached && new Date(cached.expira_em).getTime() - bufferMs > Date.now()) {
    return cached.token;
  }

  const basic = (await basicCorreios(supabase));
  const resp = await fetch(`${BASE_URL}/token/v1/autentica/cartaopostagem`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ numero: Deno.env.get("CORREIOS_CARTAO") }),
  });
  if (!resp.ok) throw new Error(`Token (${resp.status}): ${await resp.text()}`);

  const json = await resp.json();
  await supabase.from("correios_token").upsert({
    id: "singleton",
    token: json.token,
    expira_em: json.expiraEm,
    ambiente: AMBIENTE,
    atualizado_em: new Date().toISOString(),
  });
  return json.token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ erro: "Não autorizado" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const bearer = authHeader.replace(/^Bearer\s+/i, "");
    if (bearer !== serviceKey) {
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
      const authClient = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await authClient.auth.getUser();
      if (!user) {
        return new Response(JSON.stringify({ erro: "Não autorizado" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const { codigos } = await req.json();
    if (!Array.isArray(codigos) || codigos.length === 0) {
      return new Response(
        JSON.stringify({ erro: "Envie { codigos: [\"AA123456789BR\"] }" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const token = await getToken();
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };

    const objetos = await Promise.all(
      codigos.map(async (cod: string) => {
        const c = String(cod).trim().toUpperCase();
        const resp = await fetch(
          `${BASE_URL}/srorastro/v1/objetos/${c}?resultado=T`,
          { headers },
        );
        if (!resp.ok) {
          return { codigo: c, erro: `${resp.status}`, eventos: [] };
        }
        const json = await resp.json();
        const obj = json?.objetos?.[0] ?? {};
        return {
          codigo: c,
          eventos: obj.eventos ?? [],
          mensagem: obj.mensagem ?? null,
        };
      }),
    );

    return new Response(JSON.stringify({ objetos }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ erro: String(e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
