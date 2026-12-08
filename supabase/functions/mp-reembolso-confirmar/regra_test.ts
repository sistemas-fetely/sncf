import { assertEquals } from "jsr:@std/assert@1";
import { decidir, temPendenteMp, valorPendente } from "./regra.ts";

const pend = { kind: "refund", status: "pending", gateway: "Mercado Pago Pix", amount: "199.60" };

Deno.test("só conta refund pending de gateway Mercado Pago", () => {
  assertEquals(valorPendente([[pend, { ...pend, gateway: "shopify_payments" }, { ...pend, status: "success" }], [{ ...pend, amount: "10.00", gateway: "Mercado Pago Cartões" }]]), 209.6);
  assertEquals(temPendenteMp([{ ...pend, kind: "sale" }]), false);
});
Deno.test("sem refund aprovado não confirma", () => {
  assertEquals(decidir(199.6, [{ status: "rejected", amount: 199.6 }]), { confirma: false, motivo: "sem refund aprovado no MP" });
});
Deno.test("aprovado cobre o pendente com tolerância de 1 centavo", () => {
  assertEquals(decidir(199.6, [{ status: "approved", amount: 199.59, date_created: "2026-12-01T10:00:00Z" }, { status: "approved", amount: 0, date_created: "2026-12-02T10:00:00Z" }]),
    { confirma: true, valor: 199.59, aprovadoEm: "2026-12-02T10:00:00Z" });
});
Deno.test("aprovado menor que o pendente não confirma", () => {
  assertEquals(decidir(199.6, [{ status: "approved", amount: 100 }]).confirma, false);
});
