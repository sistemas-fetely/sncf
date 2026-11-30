import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Exercita o handler real com HTTP inteiramente simulado: nenhum link real é criado.
let handler: ((req: Request) => Promise<Response>) | undefined;
const servir = Deno.serve;
Deno.serve = ((fn: (req: Request) => Promise<Response>) => { handler = fn; return {}; }) as typeof Deno.serve;
await import("./index.ts");
Deno.serve = servir;

const tituloId = "00000000-0000-4000-8000-000000000001";
async function simular(opcoes: { pixLigado?: boolean; meioEfetivo?: string; anterior?: string; tipo?: string; parcelas?: unknown } = {}) {
  const fetchOriginal = globalThis.fetch;
  const nomes = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
  const originais = nomes.map(n => Deno.env.get(n));
  Deno.env.set(nomes[0], "https://banco.example");
  Deno.env.set(nomes[1], "chave-publica-simulada");
  Deno.env.set(nomes[2], "chave-servidor-simulada");
  const chamadas: { caminho: string; metodo: string; corpo: Record<string, unknown> | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const texto = req.method === "GET" || req.method === "DELETE" ? "" : await req.text();
    const corpo = texto ? JSON.parse(texto) : null;
    chamadas.push({ caminho: url.pathname, metodo: req.method, corpo });
    let resposta: unknown;
    if (url.pathname === "/auth/v1/user") resposta = { id: tituloId, email: "teste@example.com" };
    else if (url.pathname.endsWith("/rpc/tem_permissao")) resposta = true;
    else if (url.pathname.endsWith("/safrapay_config")) resposta = { ativo: true, pix_no_link: opcoes.pixLigado ?? true, ambiente: "hml", url_api_hml: "https://safra.example", url_portal_hml: "https://checkout.example", segredo_token_hml: "segredo-simulado", merchant_id_hml: "merchant-simulado" };
    else if (url.pathname.endsWith("/titulo_a_receber")) resposta = { id: tituloId, tipo_pagamento: opcoes.tipo ?? "pix", status: "aberto", valor_atual: 100, data_vencimento_atual: "2099-12-31", pedido_id: tituloId, parceiro_id: tituloId };
    else if (url.pathname.endsWith("/pedidos")) resposta = { id: tituloId, parceiro_id: tituloId };
    else if (url.pathname.endsWith("/parceiros_comerciais")) resposta = { email: "cliente@example.com", razao_social: "Cliente teste", cpf: "12345678901" };
    else if (url.pathname.endsWith("/pagamento_link") && req.method === "GET") resposta = opcoes.anterior ? [{ id: "anterior", meio: opcoes.anterior, status: "aberto", expira_em: "2099-12-31", max_parcelas: 1, valor: 100, url: "https://checkout.example/anterior", gateway_link_id: "anterior-safra" }] : [];
    else if (url.pathname.endsWith("/pagamento_link") && req.method === "POST") resposta = { id: "novo" };
    else if (url.pathname.endsWith("/pagamento_link") && req.method === "PATCH") resposta = null;
    else if (url.pathname.endsWith("/rpc/get_vault_secret")) resposta = "token-simulado";
    else if (url.pathname.endsWith("/merchant/auth")) resposta = { accessToken: "acesso-simulado" };
    else if (url.pathname.endsWith("/paymentTypes")) resposta = { supportedPaymentTypes: ["Pix"] };
    else if (url.pathname === "/v2/paymentlink") resposta = { id: "safra-novo", smartCheckoutUrl: "/novo", paymentSupportedTypes: [opcoes.meioEfetivo ?? "Pix"] };
    else if (req.method === "DELETE") resposta = {};
    else throw new Error(`HTTP não simulado: ${req.method} ${url.pathname}`);
    return new Response(JSON.stringify(resposta), { headers: { "Content-Type": "application/json" } });
  };
  try {
    if (!handler) throw new Error("Handler não capturado");
    const r = await handler(new Request("https://edge.example", { method: "POST", headers: { Authorization: "Bearer sessao-simulada", "Content-Type": "application/json" }, body: JSON.stringify({ titulo_id: tituloId, ...(opcoes.parcelas === undefined ? {} : { max_parcelas: opcoes.parcelas }) }) }));
    return { status: r.status, resposta: await r.json(), chamadas };
  } finally {
    globalThis.fetch = fetchOriginal;
    nomes.forEach((n, i) => { const valor = originais[i]; if (valor === undefined) Deno.env.delete(n); else Deno.env.set(n, valor); });
  }
}

Deno.test("handler PIX sem max_parcelas cria Pix 1x, sem exigir Credit e vincula título", async () => {
  const r = await simular({ parcelas: "ignorar" });
  assertEquals(r.status, 200);
  assertEquals(r.resposta.meio, "pix");
  const payload = r.chamadas.find(c => c.caminho === "/v2/paymentlink")?.corpo;
  assertEquals(payload?.paymentSupportedTypes, ["Pix"]);
  assertEquals(payload?.maxInstallmentNumber, 1);
  const registro = r.chamadas.find(c => c.caminho.endsWith("/pagamento_link") && c.metodo === "POST")?.corpo;
  assertEquals(registro?.titulo_id, tituloId);
  assertEquals(registro?.meio, "pix_link");
});
Deno.test("handler PIX desligado responde 409 sem chamar Safra", async () => {
  const r = await simular({ pixLigado: false });
  assertEquals(r.status, 409);
  assertEquals(r.resposta.desligado, true);
  assertEquals(r.chamadas.filter(c => c.caminho.startsWith("/v2/")).length, 0);
});
Deno.test("handler mantém exigência de parcelas só para cartão", async () => {
  assertEquals((await simular({ tipo: "cartao" })).status, 400);
});
Deno.test("handler cancela link de outro meio antes de criar PIX e reaproveita só PIX", async () => {
  const r = await simular({ anterior: "cartao_link" });
  assertEquals(r.status, 200);
  const cancelar = r.chamadas.findIndex(c => c.metodo === "DELETE");
  const criar = r.chamadas.findIndex(c => c.caminho === "/v2/paymentlink");
  assert(cancelar >= 0 && cancelar < criar);
  const vivo = await simular({ anterior: "pix_link" });
  assertEquals(vivo.resposta.reaproveitado, true);
  assertEquals(vivo.resposta.meio, "pix");
  assertEquals(vivo.chamadas.filter(c => c.caminho === "/v2/paymentlink").length, 0);
});
Deno.test("handler não entrega link se Safra habilitou só Credit", async () => {
  const r = await simular({ meioEfetivo: "Credit" });
  assertEquals(r.status, 502);
  assert(r.resposta.erro.includes("não habilitou Pix"));
  assert(r.chamadas.some(c => c.metodo === "DELETE"));
  assert(r.chamadas.some(c => c.corpo?.status === "erro"));
});