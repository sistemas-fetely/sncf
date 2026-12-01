import QRCode from "npm:qrcode@1.5.4";
import { encodeBase64 } from "https://deno.land/std@0.224.0/encoding/base64.ts";
import { cobrancaAcerto, type DadosEmail } from "./template.ts";

export async function gerarQrPix(dados: DadosEmail) {
  if (dados.contexto !== "acerto_consignado" || dados.titulo?.tipo_pagamento !== "pix") return null;
  const cobranca = cobrancaAcerto(dados);
  const payload = cobranca.copiaCola ?? cobranca.linkPix;
  if (!payload) throw new Error("título do acerto sem código PIX");
  const png = await QRCode.toBuffer(payload, { type: "png", width: 320, margin: 4, errorCorrectionLevel: "M" });
  return {
    filename: `pix-${dados.numeroNf}.png`,
    content: encodeBase64(new Uint8Array(png)),
    content_id: "pix-acerto",
  };
}