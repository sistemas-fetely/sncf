// Real authenticated RPC regression: only inputs guaranteed to roll back; no mocks or requeue.
// Run after lovable auth-session --json --self, with --allow-read --allow-env --allow-net.
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";

const sessionPath = `${Deno.env.get("HOME")}/.cache/lovable-auth/session.json`;
const sessionFile = JSON.parse(await Deno.readTextFile(sessionPath));
const session = sessionFile.session ?? sessionFile;
const token = session.access_token;
if (typeof token !== "string") throw new Error("Sessão autenticada indisponível");
const config = await Deno.readTextFile(new URL("../../.env", import.meta.url));
const url = config.match(/^VITE_SUPABASE_URL=["']?([^"'\r\n]+)/m)?.[1];
const key = config.match(/^VITE_SUPABASE_PUBLISHABLE_KEY=["']?([^"'\r\n]+)/m)?.[1];
if (!url || !key) throw new Error("Configuração pública do cliente indisponível");

async function api(path: string, body?: unknown) {
  if (!url || !key) throw new Error("Configuração pública indisponível");
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}
const fila = await api("pedidos?select=id&canal=eq.B2C&order=id&limit=1");
assertEquals(fila.status, 200);
const id = fila.data[0]?.id;
if (!id) throw new Error("Sem pedido B2C real para verificar rollback");
const rpc = (endereco: unknown, motivo = "Teste de validação sem gravação") => api("rpc/fn_b2c_corrigir_endereco_xpm", { p_pedido_id: id, p_endereco: endereco, p_motivo: motivo });

Deno.test("motivo vazio é recusado sem alterar o pedido", async () => {
  const r = await rpc({}, "   ");
  assertEquals(r.status, 400);
  assertStringIncludes(r.data.message, "Motivo é obrigatório");
});
Deno.test("chaves fora dos sete campos de endereço são recusadas", async () => {
  const r = await rpc({ modal: "teste" });
  assertEquals(r.status, 400);
  assertStringIncludes(r.data.message, "somente logradouro, numero, complemento, bairro, cep, cidade e uf");
});
Deno.test("endereço não objeto é recusado", async () => {
  for (const valor of [null, [], "Rua A"]) {
    const r = await rpc(valor);
    assertEquals(r.status, 400);
    assertStringIncludes(r.data.message, "Endereço deve ser um objeto");
  }
});
Deno.test("bloqueios do payload XPM revertem endereço, fila, evento e cliente", async () => {
  const lerPedido = async () => {
    const r = await api(`pedidos?select=endereco_entrega,parceiro_id&id=eq.${id}`);
    assertEquals(r.status, 200); return r.data[0];
  };
  const lerFila = async () => (await api(`xpm_pedido_fila_b2c?select=id,status,tentativas,ultimo_erro&pedido_id=eq.${id}&order=id`)).data;
  const lerEventos = async () => (await api(`pedido_eventos?select=id&pedido_id=eq.${id}&tipo_evento=eq.endereco_corrigido_xpm&order=id`)).data;
  const antes = await lerPedido();
  const antesFila = await lerFila();
  const antesEventos = await lerEventos();
  const lerCliente = async () => antes.parceiro_id ? (await api(`parceiros_comerciais?select=*&id=eq.${antes.parceiro_id}`)).data : [];
  const cliente = await lerCliente();
  const r = await rpc({ complemento: "x".repeat(51) });
  assertEquals(r.status, 400);
  assertStringIncludes(r.data.message, "Ainda trava na XPM:");
  assertEquals(await lerPedido(), antes);
  assertEquals(await lerFila(), antesFila);
  assertEquals(await lerEventos(), antesEventos);
  assertEquals(await lerCliente(), cliente);
});