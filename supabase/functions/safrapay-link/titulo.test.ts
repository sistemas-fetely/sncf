import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { meiosLinkTitulo, opcoesLinkTitulo, reaproveitarLinkTitulo } from "./titulo.ts";

Deno.test("PIX de título exige chave ligada e ignora parcelas usando somente Pix em 1x", () => {
  assertEquals(opcoesLinkTitulo("pix", false, null), { erro: "PIX por link desligado", status: 409, desligado: true });
  assertEquals(opcoesLinkTitulo("pix", true, "inválido"), { ehPix: true, maxParcelas: 1, meio: "pix_link", meioPedido: "pix", tipos: ["Pix"] });
});
Deno.test("cartão continua exigindo parcelas 1 a 12 e outros tipos são recusados", () => {
  assertEquals(opcoesLinkTitulo("cartao", true, null).status, 400);
  assertEquals(opcoesLinkTitulo("cartao", true, 13).status, 400);
  assertEquals(opcoesLinkTitulo("boleto", true, 1).status, 409);
  assertEquals(opcoesLinkTitulo("cartao", false, 3), { ehPix: false, maxParcelas: 3, meio: "cartao_link", meioPedido: "cartao", tipos: ["Credit"] });
});
Deno.test("link vigente de outro meio nunca é reaproveitado", () => {
  const link = { status: "aberto", meio: "cartao_link", expira_em: "2027-01-01", max_parcelas: 1, valor: 100 };
  assertEquals(reaproveitarLinkTitulo(link, "pix_link", 1, 100, false, 0), false);
  assertEquals(reaproveitarLinkTitulo({ ...link, meio: "pix_link" }, "pix_link", 1, 100, false, 0), true);
  assertEquals(reaproveitarLinkTitulo({ ...link, meio: "pix_link" }, "pix_link", 1, 100, true, 0), false);
});
Deno.test("conferência dos meios efetivos reconhece Pix e não confunde Credit", () => {
  assertEquals(meiosLinkTitulo({ paymentSupportedTypes: [{ name: "Pix" }] }), ["Pix"]);
  assertEquals(meiosLinkTitulo({ paymentSupportedTypes: ["Credit"] })?.includes("Pix"), false);
  assertEquals(meiosLinkTitulo({}), null);
});