import { assertEquals, assertNotEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stub } from "https://deno.land/std@0.224.0/testing/mock.ts";
import { chaveIdempotenciaNf } from "./idempotencia.ts";

Deno.test("fluxo de envio preserva venda direta, envia QR/cc e registra erro sem chave (serviços simulados)", async (t) => {
  const vars = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
  const anteriores = vars.map((key) => Deno.env.get(key));
  Deno.env.set("SUPABASE_URL", "https://banco.test");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-machine-key");
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const serve = stub(Deno, "serve", ((callback: (req: Request) => Promise<Response>) => {
    handler = callback;
    return {};
  }) as typeof Deno.serve);
  try {
    await import("./index.ts");
    const executar = handler;
    if (!executar) throw new Error("Handler não registrado");
    for (const caso of ["acerto", "sem_chave", "venda_direta"]) {
      await t.step(caso, async () => {
        const enviados: Record<string, unknown>[] = [];
        const updates: Record<string, unknown>[] = [];
        const chaves: Array<string | null> = [];
        let tentativas = 0;
        const retorno = (data: unknown) => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
        const fetchMock = stub(globalThis, "fetch", async (input, init) => {
          const request = new Request(input, init);
          const url = new URL(request.url);
          if (url.hostname === "api.resend.com") {
            chaves.push(request.headers.get("Idempotency-Key"));
            enviados.push(await request.json());
            return retorno({ id: "test-email" });
          }
          if (url.hostname !== "banco.test") throw new Error("Acesso externo bloqueado no teste");
          if (url.pathname.includes("/storage/")) {
            return new Response(url.pathname.endsWith("xml") ? "<nfeProc><NFe></NFe></nfeProc>" : "%PDF-1.4 fixture");
          }
          if (url.pathname.endsWith("/rpc/get_vault_secret")) return retorno("test-resend-key");
          const table = url.pathname.split("/").pop();
          if (request.method !== "GET") {
            if (table === "nf_email_cliente_fila") updates.push(await request.json());
            return new Response(null, { status: 204 });
          }
          switch (table) {
            case "nf_email_cliente_fila": return retorno([{ id: "test-fila", nf_id: "test-nf", pedido_id: "test-pedido", destinatario: "cliente@example.test", cc: ["financeiro.corp@fetelycorp.com.br"], contexto: caso === "venda_direta" ? "venda_direta" : "acerto_consignado", assunto: "RETIFICAÇÃO — NF 001184", tentativas, enviado_em: null }]);
            case "nfs_emitidas": return retorno({ id: "test-nf", numero: "001184", situacao: "autorizada", emitente_cnpj: "63591078000148", xml_storage_path: "nf.xml", pdf_storage_path: "nf.pdf" });
            case "pedidos": return retorno({ id_externo: "ACE-202611-002", parceiro_id: "test-parceiro", nf_email_enviado_em: "2026-11-30T23:00:00Z" });
            case "parceiros_comerciais": return retorno({ razao_social: "Parceiro Ltda" });
            case "consignado_acerto": return retorno({ numero: "ACE-202611-002", competencia: "2026-11-01", periodo_inicio: "2026-11-01", periodo_fim: "2026-11-30", valor_total: 1378.33, titulo_id: "test-titulo", parceiro_id: "test-parceiro" });
            case "titulo_a_receber": return retorno({ valor_bruto: 1378.33, data_vencimento_atual: "2026-12-10", tipo_pagamento: "pix", link_pagamento: "00020126580014BR.GOV.BCB.PIX0128pix.itau@fetelycorp.com.br", pix_txid: "ACE002", linha_digitavel: null });
            case "consignado_contrato": return retorno({ conta_recebimento_id: "test-conta" });
            case "contas_bancarias": return retorno({ nome_exibicao: "Itaú Fetely", banco: "Itaú", numero_conta: "12345-6", agencia: "1234", chave_pix: caso === "sem_chave" ? null : "pix.itau@fetelycorp.com.br", chave_pix_tipo: "email" });
            default: throw new Error(`Consulta inesperada: ${table}`);
          }
        });
        try {
          const response = await executar(new Request("https://edge.test", { method: "POST", headers: { Authorization: "Bearer test-machine-key" }, body: "{}" }));
          const result = await response.json();
          assertEquals(response.status, 200);
          if (caso === "sem_chave") {
            assertEquals(enviados.length, 0);
            assertEquals(result.falhas, 1);
            assertEquals(updates[0].status, "erro");
            assertEquals(updates[0].ultimo_erro, "conta de recebimento sem chave PIX");
          } else {
            assertEquals(result.enviados, 1);
            assertEquals(updates[0].status, "enviado");
            assertEquals(enviados[0].cc, ["financeiro.corp@fetelycorp.com.br"]);
            assertEquals(chaves[0], await chaveIdempotenciaNf("test-fila", String(enviados[0].subject), 1));
            const attachments = enviados[0].attachments as Array<Record<string, unknown>>;
            assertEquals(attachments.length, caso === "acerto" ? 3 : 2);
            if (caso === "acerto") {
              assertEquals(attachments[2].filename, "pix-001184.png");
              assertEquals(attachments[2].content_id, "pix-acerto");
              assertStringIncludes(String(enviados[0].html), 'src="cid:pix-acerto"');
              assertStringIncludes(String(enviados[0].text), "Chave PIX (email): pix.itau@fetelycorp.com.br");
              assertStringIncludes(String(enviados[0].text), "substitui o enviado em 30/11/2026");
              // Reexecução da mesma tentativa usa a mesma chave; a tentativa seguinte muda.
              const chamar = () => executar(new Request("https://edge.test", { method: "POST", headers: { Authorization: "Bearer test-machine-key" }, body: "{}" }));
              assertEquals((await (await chamar()).json()).enviados, 1);
              assertEquals(chaves[1], chaves[0]);
              tentativas = 1;
              assertEquals((await (await chamar()).json()).enviados, 1);
              assertNotEquals(chaves[2], chaves[0]);
              assertEquals(chaves[2], await chaveIdempotenciaNf("test-fila", String(enviados[0].subject), 2));
            } else {
              assertEquals(enviados[0].subject, "Fetély - Sua nota fiscal - Pedido ACE-202611-002");
              assertEquals(String(enviados[0].html).includes("cid:"), false);
            }
          }
        } finally { fetchMock.restore(); }
      });
    }
  } finally {
    serve.restore();
    vars.forEach((key, i) => { const anterior = anteriores[i]; if (anterior === undefined) Deno.env.delete(key); else Deno.env.set(key, anterior); });
  }
});