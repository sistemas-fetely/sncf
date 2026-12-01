import { assertEquals, assertRejects, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { decodeBase64 } from "https://deno.land/std@0.224.0/encoding/base64.ts";
import { decode } from "npm:fast-png@6.4.0";
import jsQR from "npm:jsqr@1.4.0";
import { gerarQrPix } from "./pix.ts";
import { montarEmailNf, type DadosEmail } from "./template.ts";

const dados: DadosEmail = {
  contexto: "acerto_consignado", assunto: "RETIFICAÇÃO — NF 001184", numeroNf: "001184",
  pedidoRef: "ACE-202611-002", cliente: "Parceiro",
  acerto: { numero: "ACE-202611-002", competencia: "2026-11-01", periodo_inicio: null, periodo_fim: null, valor_total: 1378.33 },
  titulo: { valor_bruto: 1378.33, data_vencimento_atual: "2026-12-10", tipo_pagamento: "pix", link_pagamento: "00020126580014BR.GOV.BCB.PIX0128pix.itau@fetelycorp.com.br", pix_txid: "ACE002", linha_digitavel: null },
  conta: { nome_exibicao: "Itaú Fetely", banco: "Itaú", numero_conta: "12345-6", agencia: "1234", chave_pix: "pix.itau@fetelycorp.com.br", chave_pix_tipo: "email" },
};

Deno.test("QR PNG decodifica exatamente o payload do título e é embutido pelo CID do anexo", async () => {
  const qr = await gerarQrPix(dados);
  if (!qr) throw new Error("QR ausente");
  assertEquals(qr.filename, "pix-001184.png");
  const png = decode(decodeBase64(qr.content));
  const decodeQr = jsQR as unknown as (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
  const decoded = decodeQr(new Uint8ClampedArray(png.data), png.width, png.height);
  assertEquals(decoded?.data, dados.titulo?.link_pagamento);
  assertStringIncludes(montarEmailNf({ ...dados, qrCid: qr.content_id }).html, 'src="cid:pix-acerto"');
});

Deno.test("QR não permite PIX sem chave ou sem payload", async () => {
  await assertRejects(() => gerarQrPix({ ...dados, conta: null }), Error, "conta de recebimento sem chave PIX");
  await assertRejects(() => gerarQrPix({ ...dados, titulo: { valor_bruto: 1378.33, data_vencimento_atual: null, tipo_pagamento: "pix", link_pagamento: null, pix_txid: "ACE002", linha_digitavel: null } }), Error, "título do acerto sem código PIX");
});

Deno.test("venda direta não gera QR mesmo com dados PIX presentes", async () => {
  assertEquals(await gerarQrPix({ ...dados, contexto: "venda_direta" }), null);
});