// MP-REEMBOLSO-CONFIRMAR — confirma no Mercado Pago os reembolsos Shopify que ficam "pending".
// Auth: agendamento gerenciado, x-cron-secret (SYNC_CRON_SECRET no cofre) ou sessão super_admin. Token MP pelo cofre (mp_conta_dim MP-SHOPIFY).
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { autorizarSync } from "./auth.ts";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { decidir, temPendenteMp, valorPendente, type TxShopify } from "./regra.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const CONFERIDO_POR = "Rotina MP-REEMBOLSO-CONFIRMAR (API Mercado Pago)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Agendamento gerenciado primeiro; senão x-cron-secret ou sessão super_admin.
  if (authenticateCronRequest(req.clone()) !== null) {
    try {
      await autorizarSync(req, db);
    } catch (e) {
      return json({ error: (e as Error).message }, 401);
    }
  }
  try {
    const { data: conta, error: eConta } = await db.from("mp_conta_dim").select("segredo_cofre").eq("codigo", "MP-SHOPIFY").single();
    if (eConta || !conta?.segredo_cofre) throw new Error(`Conta MP-SHOPIFY sem segredo: ${eConta?.message ?? "vazio"}`);
    const { data: token, error: eTok } = await db.rpc("get_vault_secret", { p_name: conta.segredo_cofre });
    if (eTok || typeof token !== "string" || !token) throw new Error("Token do Mercado Pago indisponível no cofre.");

    const { data: rows, error: eRows } = await db.from("shopify_reembolsos").select("order_id, transactions")
      .filter("transactions", "cs", JSON.stringify([{ kind: "refund", status: "pending" }]));
    if (eRows) throw new Error(`Leitura de shopify_reembolsos: ${eRows.message}`);
    const porPedido = new Map<string, TxShopify[][]>();
    for (const r of rows ?? []) {
      if (!r.order_id || !temPendenteMp(r.transactions as TxShopify[])) continue;
      porPedido.set(r.order_id, [...(porPedido.get(r.order_id) ?? []), r.transactions as TxShopify[]]);
    }
    const ids = [...porPedido.keys()];
    const { data: jaConf, error: eConf } = ids.length
      ? await db.from("shopify_reembolso_mp_confirmacao").select("order_id").in("order_id", ids)
      : { data: [], error: null };
    if (eConf) throw new Error(`Leitura de confirmações: ${eConf.message}`);
    const conferidos = new Set((jaConf ?? []).map((x) => x.order_id));

    const confirmados: string[] = [];
    const pendentes: { order_id: string; motivo: string }[] = [];
    let verificados = 0;
    for (const orderId of ids) {
      if (conferidos.has(orderId)) continue;
      verificados++;
      const { data: rec } = await db.from("vw_recebivel_b2c_pedido").select("mp_payment_id").eq("shopify_id", orderId).not("mp_payment_id", "is", null).limit(1);
      let paymentId = rec?.[0]?.mp_payment_id as string | undefined;
      if (!paymentId) {
        const { data: ped } = await db.from("shopify_pedidos").select("payment_reference").eq("shopify_id", orderId).limit(1);
        paymentId = ped?.[0]?.payment_reference ?? undefined;
      }
      if (!paymentId || !/^\d+$/.test(String(paymentId).trim())) {
        console.log(`mp-reembolso-confirmar: pedido ${orderId} sem mp_payment_id`);
        pendentes.push({ order_id: orderId, motivo: "sem mp_payment_id" });
        continue;
      }
      paymentId = String(paymentId).trim();
      const resp = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}/refunds`, { headers: { Authorization: `Bearer ${token}` } });
      if (!resp.ok) {
        pendentes.push({ order_id: orderId, motivo: `MP respondeu ${resp.status}: ${(await resp.text()).slice(0, 200)}` });
        continue;
      }
      const refunds = await resp.json();
      const d = decidir(valorPendente(porPedido.get(orderId)!), Array.isArray(refunds) ? refunds : []);
      if (!d.confirma) { pendentes.push({ order_id: orderId, motivo: d.motivo }); continue; }
      const { error: eIns } = await db.from("shopify_reembolso_mp_confirmacao").upsert({
        order_id: orderId, mp_payment_id: paymentId, valor: d.valor, mp_refund_aprovado_em: d.aprovadoEm,
        conferido_em: new Date().toISOString(), conferido_por: CONFERIDO_POR,
      }, { onConflict: "order_id", ignoreDuplicates: true });
      if (eIns) { pendentes.push({ order_id: orderId, motivo: `falha ao gravar: ${eIns.message}` }); continue; }
      confirmados.push(orderId);
    }
    return json({ verificados, confirmados, pendentes });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
