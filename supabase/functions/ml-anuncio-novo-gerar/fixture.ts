// Modelo "Anunciar em massa" de teste: aba da categoria Velas (linha 1 caminho, 3 cabeçalho, 4 Obrigatório,
// linhas 5–8 de ajuda, linha 9 com estilo de dados), aba de ajuda e aba oculta — XML cru, como o ML exporta.
import { strToU8, zipSync } from "npm:fflate@0.8.2";

export const CAT_VELA = "Festas e Lembrancinhas > Decoração de Festa > Estrelinhas e Velas";
export const CAB_VELA = ["Título", "Condição", "Código universal de produto\n(EAN/UPC)", "Varia por: Nome comercial da cor", "Fotos", "SKU", "Estoque", "Preço [R$]",
  "Formato de venda", "Descrição", "Tipo de anúncio", "Forma de envio", "Custo de envio", "Retirar pessoalmente", "Tipo de garantia", "Tempo de garantia",
  "Unidade de Tempo de garantia", "Marca", "Modelo", "Linha", "Cor", "Tipo de produto", "Set", "Forma", "Material", "Quantidade", "Altura", "Unidade de Altura", "Base",
  "Largura (cm)", "Altura (cm)", "Profundidade (cm)", "Peso físico (kg)", "NCM", "Personagem"];
export const OBRIG_VELA = new Set(["Título", "Condição", "Fotos", "Preço [R$]", "Tipo de anúncio", "Marca", "Modelo", "NCM", "Largura (cm)", "Altura (cm)", "Profundidade (cm)", "Peso físico (kg)"]);

const col = (i: number) => { let n = i + 1, s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
export function modeloVela(cabecalhos = CAB_VELA, obrig = OBRIG_VELA): Uint8Array {
  const ss: string[] = []; const s = (t: string) => { let i = ss.indexOf(t); if (i < 0) { ss.push(t); i = ss.length - 1; } return i; };
  const linha = (n: number, vals: (string | null)[], st = "1") => `<row r="${n}">` + vals.map((v, i) => v == null ? `<c r="${col(i)}${n}" s="${st}"/>` : `<c r="${col(i)}${n}" s="${st}" t="s"><v>${s(v)}</v></c>`).join("") + `</row>`;
  const rows = [linha(1, [CAT_VELA]), linha(2, ["Preencha a partir da linha 9"]), linha(3, cabecalhos), linha(4, cabecalhos.map((c) => obrig.has(c.split("\n")[0]) ? "Obrigatório" : "Opcional")),
    linha(5, ["ajuda"]), linha(6, ["ajuda"]), linha(7, ["ajuda"]), linha(8, ["exemplo"]), linha(9, cabecalhos.map(() => null), "2")];
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${col(cabecalhos.length - 1)}9"/><sheetData>${rows.join("")}</sheetData><mergeCells count="1"><mergeCell ref="A1:F1"/></mergeCells><dataValidations count="1"><dataValidation type="list" sqref="K9:K5000"><formula1>hidden!$A$1:$A$2</formula1></dataValidation></dataValidations></worksheet>`;
  const simples = (vals: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${vals.map((v, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>${s(v)}</v></c></row>`).join("")}</sheetData></worksheet>`;
  const ajuda = simples(["Como anunciar"]), hidden = simples(["Clássico", "Premium"]);
  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${ss.length}" uniqueCount="${ss.length}">${ss.map((t) => `<si><t>${esc(t)}</t></si>`).join("")}</sst>`;
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets><sheet name="Ajuda" sheetId="1" r:id="rId1"/><sheet name="Velas" sheetId="2" r:id="rId2"/><sheet name="hidden" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3].map((i) => `<Relationship Id="rId${i}" Type="${R}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId4" Type="${R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(ajuda), "xl/worksheets/sheet2.xml": strToU8(sheet), "xl/worksheets/sheet3.xml": strToU8(hidden),
    "xl/sharedStrings.xml": strToU8(sst),
  });
}
