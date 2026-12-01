// Teste de fluxo: toda chamada externa é interceptada, nenhum e-mail real sai.
import { assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stub } from "https://deno.land/std@0.224.0/testing/mock.ts";
import { FakeTime } from "https://deno.land/std@0.224.0/testing/time.ts";
import { chaveIdempotenciaResend } from "./resend-idempotencia.ts";

type Fixture = {
  importar: () => Promise<unknown>;
  corpo: Record<string, unknown>;
  base: string;
  contador?: boolean;
  consultar: (table: string, tentativa: number) => unknown;
};

export async function verificarFluxoIdempotencia(fixture: Fixture): Promise<void> {
  const nomes = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
  const valores = nomes.map(nome => Deno.env.get(nome));
  Deno.env.set("SUPABASE_URL", "https://banco.test");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-machine-key");
  const tempo = new FakeTime("2026-12-01T01:50:00.000Z");
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const serve = stub(Deno, "serve", ((fn: typeof handler) => { handler = fn; return {}; }) as typeof Deno.serve);
  let tentativa = 0;
  const enviados: Array<{ chave: string; assunto: string; corpo: unknown }> = [];
  const registros: Record<string, unknown>[] = [];
  const retorno = (data: unknown) => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  const fetchMock = stub(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === "api.resend.com") {
      const corpo = await request.json();
      const chave = request.headers.get("Idempotency-Key") ?? "";
      const anterior = enviados.find(envio => envio.chave === chave);
      enviados.push({ chave, assunto: corpo.subject, corpo });
      if (anterior && JSON.stringify(anterior.corpo) !== JSON.stringify(corpo)) {
        return new Response(JSON.stringify({ name: "invalid_idempotent_request" }), { status: 409 });
      }
      return retorno({ id: "test-email" });
    }
    if (url.hostname !== "banco.test") throw new Error("Acesso externo bloqueado no teste");
    if (url.pathname.includes("/auth/")) return retorno({ id: "test-user" });
    if (url.pathname.includes("/storage/")) return new Response(url.pathname.endsWith("xml") ? "<nfeProc><NFe></NFe></nfeProc>" : "%PDF-1.4 fixture");
    const table = url.pathname.split("/").pop() ?? "";
    if (table === "get_vault_secret") return retorno("test-resend-key");
    if (table === "fn_email_pode_enviar") return retorno({ autorizacao: "permitido" });
    if (table === "fn_portal_link_extrato_emitir" || table === "fn_portal_link_posicao_emitir") return retorno({ token: "test-token", expira_em: "2026-12-31T01:50:00Z" });
    if (request.method !== "GET") {
      registros.push(await request.json());
      return table === "portal_sessao" ? retorno([{ id: "test-session" }]) : new Response(null, { status: 204 });
    }
    return retorno(fixture.consultar(table, tentativa));
  });
  try {
    await fixture.importar();
    const executar = handler;
    if (!executar) throw new Error("Handler não registrado");
    const chamar = async () => {
      const response = await executar(new Request("https://edge.test", {
        method: "POST", headers: { Authorization: "Bearer test-machine-key" }, body: JSON.stringify(fixture.corpo),
      }));
      assertEquals(response.status, 200);
      const result = await response.json();
      assertEquals(result.falhas ?? [], typeof result.falhas === "number" ? 0 : []);
      assertEquals(result.duplicate ?? false, false);
      assertEquals(result.enviados ?? result.success, result.success === undefined ? 1 : true);
    };
    await chamar();
    const carimbo = fixture.contador ? 1 : new Date().toISOString();
    assertEquals(enviados[0].chave, await chaveIdempotenciaResend(fixture.base, enviados[0].assunto, carimbo));
    await chamar();
    assertEquals(enviados[1].chave, enviados[0].chave);
    tentativa = 1;
    tempo.tick(1000);
    await chamar();
    assertNotEquals(enviados[2].chave, enviados[0].chave);
    assertEquals(enviados[2].chave, await chaveIdempotenciaResend(fixture.base, enviados[2].assunto, fixture.contador ? 2 : new Date().toISOString()));
    assertEquals(registros.filter(r => r.status === "enviado" || r.status === "sent").length, 3);
  } finally {
    fetchMock.restore(); serve.restore(); tempo.restore();
    nomes.forEach((nome, i) => { const valor = valores[i]; if (valor === undefined) Deno.env.delete(nome); else Deno.env.set(nome, valor); });
  }
}