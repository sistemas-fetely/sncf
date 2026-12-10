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

type RastreioOutcome =
  | { codigo: string; resultado: "atualizado"; status: string; entregue: boolean | null }
  | { codigo: string; resultado: "sem_eventos" }
  | { codigo: string; resultado: "erro"; status: string };

async function rastrearEGravar(token: string, codigo: string): Promise<RastreioOutcome> {
  const c = codigo.trim().toUpperCase();
  let eventos: any[] = [];
  let servico: string | null = null;
  let status_atual = "";
  let data_ultima: string | null = null;
  let previsao_entrega: string | null = null;
  let temEventos = false;
  let erroFetch: string | null = null;

  try {
    const url = `${BASE_URL}/srorastro/v1/objetos/${c}?resultado=T`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Accept-Language": "pt-BR",
        idioma: "pt-BR",
      },
    });
    const bodyText = await resp.text();
    console.log(`SRO ${c} status=${resp.status} body=${bodyText.slice(0, 600)}`);

    if (!resp.ok) {
      erroFetch = `[erro SRO ${resp.status}] ${bodyText.slice(0, 200)}`;
    } else {
      const json = JSON.parse(bodyText);
      const obj = json?.objetos?.[0] ?? {};
      const evs = Array.isArray(obj?.eventos) ? obj.eventos : [];
      if (evs.length > 0) {
        temEventos = true;
        eventos = evs;
        const ultimo = evs[0];
        servico = obj?.tipoPostal?.categoria ?? obj?.tipoPostal?.descricao ?? null;
        status_atual = ultimo?.descricao ?? "(sem descrição)";
        data_ultima = ultimo?.dtHrCriado ?? null;
        const dtPrev: string | undefined = obj?.dtPrevista;
        if (typeof dtPrev === "string" && dtPrev.length >= 10) {
          previsao_entrega = dtPrev.slice(0, 10);
        }
      }
    }
  } catch (e) {
    erroFetch = `[exceção] ${String(e).slice(0, 200)}`;
    console.log(`SRO ${c} exceção: ${e}`);
  }

  if (erroFetch) {
    return { codigo: c, resultado: "erro", status: erroFetch };
  }

  if (!temEventos) {
    console.log(`[sem eventos] ${c}`);
    return { codigo: c, resultado: "sem_eventos" };
  }

  const registro: Record<string, unknown> = {
    codigo_rastreio: c,
    servico,
    status_atual,
    data_ultima_atualizacao: data_ultima,
    eventos,
    atualizado_em: new Date().toISOString(),
  };
  if (previsao_entrega) registro.previsao_entrega = previsao_entrega;

  const { data: gravado, error } = await supabase
    .from("pedido_rastreamento")
    .upsert(registro, { onConflict: "codigo_rastreio" })
    .select("entregue")
    .maybeSingle();
  if (error) {
    console.log(`UPSERT erro ${c}: ${error.message}`);
    return { codigo: c, resultado: "erro", status: `[erro gravação] ${error.message}` };
  }

  return { codigo: c, resultado: "atualizado", status: status_atual, entregue: gravado?.entregue ?? null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Auth: aceita x-cron-secret (cron) OU usuário autenticado (disparo manual)
  const cronSecret = req.headers.get("x-cron-secret");
  let autorizado = false;
  if (cronSecret) {
    const { data: expected } = await supabase.rpc("get_vault_secret", {
      p_name: "SYNC_CRON_SECRET",
    });
    if (expected && cronSecret === String(expected)) autorizado = true;
  }
  if (!autorizado) {
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data } = await userClient.auth.getUser();
      if (data?.user) autorizado = true;
    }
  }
  if (!autorizado) {
    return new Response(JSON.stringify({ erro: "Não autorizado" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const codigosInput: string[] = Array.isArray(body?.codigos) ? body.codigos : [];
    const modoManual = codigosInput.length > 0;
    let codigos: string[] = codigosInput;

    if (!modoManual) {
      // Lote padrão: vigentes não-entregues. Consulta manual pode atualizar histórico,
      // mas os gatilhos do banco impedem efeitos desse código antigo no pedido.
      const { data: todos } = await supabase
        .from("vw_pedido_rastreio_vigente")
        .select("codigo_rastreio")
        .eq("entregue", false);

      codigos = (todos ?? []).map((r: any) => r.codigo_rastreio);
    }

    if (codigos.length === 0) {
      return new Response(
        JSON.stringify({ processados: 0, atualizados: 0, sem_eventos: 0, erros: 0, resultados: [], msg: "Nada a rastrear." }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const token = await getToken();
    const resultados: RastreioOutcome[] = [];
    let atualizados = 0;
    let sem_eventos = 0;
    let erros = 0;
    for (const cod of codigos) {
      const r = await rastrearEGravar(token, cod);
      resultados.push(r);
      if (r.resultado === "atualizado") atualizados++;
      else if (r.resultado === "sem_eventos") sem_eventos++;
      else erros++;
    }

    return new Response(
      JSON.stringify({ processados: codigos.length, atualizados, sem_eventos, erros, resultados }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return new Response(JSON.stringify({ erro: String(e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
