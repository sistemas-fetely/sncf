// Cache permanente de XML/PDF das NFs de saída no bucket privado `contabil`.
// O Bling só entrega links assinados que expiram (~48h); o pacote do contador
// precisa dos bytes, então eles são copiados para nfs/<AAAA-MM>/saida/.
// Resolução de link + validação de bytes vivem em _shared/bling/nf-anexo.ts.
import { resolverLinkPdfFresco, baixarPdfValidado, validarXmlNf } from "./bling/nf-anexo.ts";
import { gerarResumoNfePdf } from "./nfe-resumo-pdf.ts";

export const BUCKET_CONTABIL = "contabil";

/** NF-SEM-CHAVE-FORA-DO-PACOTE (05/12/2026): NF de saída cancelada sem chave de
 *  44 dígitos nunca foi autorizada na SEFAZ — não existe documento fiscal.
 *  Não é erro nem faltante: retrofit, sync e pacote a ignoram. */
export const CHAVE_NFE_REGEX = /^\d{44}$/;
export function semDocumentoFiscal(nf: { situacao?: string | null; chave_acesso?: string | null }): boolean {
  if (nf.situacao !== "cancelada") return false;
  return !CHAVE_NFE_REGEX.test(String(nf.chave_acesso ?? "").trim());
}

export type NfCacheRow = {
  id: string;
  bling_id: string | null;
  numero: string | null;
  serie: string | null;
  pdf_url: string | null;
  xml_url: string | null;
  data_emissao: string | null;
  situacao: string | null;
  chave_acesso?: string | null;
  origem?: string | null;
  xml_storage_path?: string | null;
  pdf_storage_path?: string | null;
  pdf_origem?: string | null;
};

export function caminhoNfSaida(nf: NfCacheRow, ext: "xml" | "pdf"): string {
  const comp = (nf.data_emissao ?? "").slice(0, 7) || "sem-data";
  const num = String(nf.numero ?? nf.id).replace(/[^0-9A-Za-z-]/g, "");
  const serie = String(nf.serie ?? "0").replace(/[^0-9A-Za-z-]/g, "");
  return `nfs/${comp}/saida/${num}-${serie}.${ext}`;
}

/** Caminho do XML de NF de entrada: nfs/<AAAA-MM>/entrada/<chave>.xml (mesmo do Qive). */
export function caminhoNfEntrada(chave: string, dataEmissao: string | null, ext: "xml" | "pdf" = "xml"): string {
  const comp = (dataEmissao ?? "").slice(0, 7) || "sem-data";
  return `nfs/${comp}/entrada/${chave.replace(/\D/g, "")}.${ext}`;
}

/** Guarda o XML de uma NF de entrada (Bling/Qive) e marca as linhas de nfs_stage
 *  dessa chave. Lança com a mensagem real; quem chama decide se é best-effort. */
export async function cachearNfEntradaXml(supabase: any, chave: string, dataEmissao: string | null, xmlTexto: string) {
  const xml = validarXmlNf(xmlTexto, { chave });
  const path = caminhoNfEntrada(chave, dataEmissao);
  const up = await supabase.storage.from(BUCKET_CONTABIL)
    .upload(path, new TextEncoder().encode(xml), { contentType: "application/xml", upsert: true });
  if (up.error) throw new Error(`NF entrada ${chave}: upload do XML falhou: ${up.error.message}`);
  const { error } = await supabase.from("nfs_stage")
    .update({ xml_storage_path: path, arquivos_sincronizados_em: new Date().toISOString() })
    .eq("nf_chave_acesso", chave).is("xml_storage_path", null);
  if (error) throw new Error(`NF entrada ${chave}: XML guardado, mas a marcação falhou: ${error.message}`);
  return path;
}

/** Baixa XML e PDF, grava no Storage e marca a NF. Lança com a mensagem real. */
export async function cachearNfSaida(supabase: any, nf: NfCacheRow) {
  if (nf.origem === "sublimity") return cachearResumoXmlGuardado(supabase, nf);
  const ctx = { nf_id: nf.id, numero: nf.numero };
  const link = await resolverLinkPdfFresco(supabase, null, nf);
  // XML primeiro: é o documento fiscal que o contador escritura. O PDF (DANFE)
  // é complemento — se o Bling recusar, o XML fica guardado e o erro registrado.
  const xmlUrl = link.xml ?? nf.xml_url;
  if (!xmlUrl) throw new Error(`NF ${nf.numero}: Bling não informou o link do XML`);
  let corpoXml = xmlUrl;
  if (xmlUrl.startsWith("http")) {
    const resXml = await fetch(xmlUrl);
    corpoXml = await resXml.text();
    if (!resXml.ok) throw new Error(`NF ${nf.numero}: download do XML falhou [${resXml.status}]: ${corpoXml.slice(0, 200)}`);
  }
  const xml = validarXmlNf(corpoXml, ctx);
  const pathXml = caminhoNfSaida(nf, "xml");
  const up2 = await supabase.storage.from(BUCKET_CONTABIL)
    .upload(pathXml, new TextEncoder().encode(xml), { contentType: "application/xml", upsert: true });
  if (up2.error) throw new Error(`NF ${nf.numero}: upload do XML falhou: ${up2.error.message}`);

  // PDF: tenta o DANFE oficial do Bling. O site do Bling recusa (HTTP 403) os
  // downloads vindos do servidor de funções (bloqueio por origem — do sandbox
  // o mesmo link entrega o PDF), então o fallback é o Resumo NF-e gerado do XML.
  let pathPdf: string | null = null;
  let pdfOrigem: "bling" | "gerado_xml" | null = null;
  let erroPdf: string | null = null;
  const p = caminhoNfSaida(nf, "pdf");
  let pdf: Uint8Array | null = null;
  let falhaBling: string | null = null;
  try {
    pdf = await baixarPdfValidado(link.url, link.origem, ctx);
    pdfOrigem = "bling";
  } catch (e) {
    falhaBling = e instanceof Error ? e.message : String(e);
    try {
      pdf = await gerarResumoNfePdf(xml);
      pdfOrigem = "gerado_xml";
    } catch (e2) {
      erroPdf = `PDF: Bling (${falhaBling}); gerar do XML (${e2 instanceof Error ? e2.message : String(e2)})`;
    }
  }
  if (pdf) {
    const up1 = await supabase.storage.from(BUCKET_CONTABIL)
      .upload(p, pdf, { contentType: "application/pdf", upsert: true });
    if (up1.error) { erroPdf = `PDF: upload falhou: ${up1.error.message}`; pdfOrigem = null; }
    else pathPdf = p;
  }

  const { error } = await supabase.from("nfs_emitidas").update({
    pdf_storage_path: pathPdf,
    pdf_origem: pdfOrigem,
    xml_storage_path: pathXml,
    arquivos_sincronizados_em: new Date().toISOString(),
    arquivos_erro: erroPdf,
  }).eq("id", nf.id);
  if (error) throw new Error(`NF ${nf.numero}: arquivos guardados, mas a marcação falhou: ${error.message}`);
  return { pdf: pathPdf, xml: pathXml, erroPdf, pdfOrigem, falhaBling };
}

/** Série 2: usa exclusivamente o XML já guardado, sem consultar o Bling. */
export async function cachearResumoXmlGuardado(supabase: any, nf: NfCacheRow) {
  if (nf.pdf_storage_path) return { pdf: nf.pdf_storage_path, xml: nf.xml_storage_path, erroPdf: null, pdfOrigem: nf.pdf_origem, falhaBling: null };
  if (!nf.xml_storage_path) throw new Error(`NF ${nf.numero}: XML não guardado para gerar o Resumo NF-e`);
  const { data, error: downloadError } = await supabase.storage.from(BUCKET_CONTABIL).download(nf.xml_storage_path);
  if (downloadError || !data) throw new Error(`NF ${nf.numero}: leitura do XML guardado falhou: ${downloadError?.message ?? "arquivo vazio"}`);
  const xml = validarXmlNf(await data.text(), { nf_id: nf.id, numero: nf.numero });
  const pdf = await gerarResumoNfePdf(xml);
  const path = caminhoNfSaida(nf, "pdf");
  const { error: uploadError } = await supabase.storage.from(BUCKET_CONTABIL).upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (uploadError) throw new Error(`NF ${nf.numero}: upload do Resumo NF-e falhou: ${uploadError.message}`);
  const { error } = await supabase.from("nfs_emitidas").update({
    pdf_storage_path: path, pdf_origem: "gerado_xml", arquivos_erro: null,
    arquivos_sincronizados_em: new Date().toISOString(),
  }).eq("id", nf.id).is("pdf_storage_path", null);
  if (error) throw new Error(`NF ${nf.numero}: PDF guardado, mas a marcação falhou: ${error.message}`);
  return { pdf: path, xml: nf.xml_storage_path, erroPdf: null, pdfOrigem: "gerado_xml", falhaBling: null };
}
