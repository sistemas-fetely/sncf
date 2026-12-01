// Planilha de exemplo no formato real do ML "Modifique seus anúncios" (aba Anúncios + Ajuda + hidden +
// dropdown_options_hidden, abas ocultas e validação de dados), montada em XML cru para os testes.
import { strToU8, zipSync } from "npm:fflate@0.8.2";

const CHAVES = ["ITEM_ID", "SKU", "TITLE", "QUANTITY", "PRICE", "STATUS", "LISTING_TYPE", "CATEGORY"];
export function planilhaExemplo(semColunas: string[] = [], tresLinhas = false, condicoes = false): Uint8Array {
  const CH = condicoes ? [...CHAVES, "DESCRIPTION", "LOCAL_PICKUP"] : CHAVES;
  const extra = (v: (string | number | null)[]) => condicoes ? [...v, "Descrição antiga", "Aceita"] : v;
  const ss: string[] = [];
  const s = (t: string) => { let i = ss.indexOf(t); if (i < 0) { ss.push(t); i = ss.length - 1; } return i; };
  const col = (i: number) => String.fromCharCode(65 + i);
  const linha = (n: number, vals: (string | number | null)[]) => `<row r="${n}">` + vals.map((v, i) => v == null ? `<c r="${col(i)}${n}" s="1"/>` :
    typeof v === "number" ? `<c r="${col(i)}${n}" s="2"><v>${v}</v></c>` : `<c r="${col(i)}${n}" s="1" t="s"><v>${s(v)}</v></c>`).join("") + `</row>`;
  const rows = [linha(1, CH.map((k) => semColunas.includes(k) ? null : k)), linha(2, CH.map(() => "tipo")), linha(3, CH.map(() => "x")), linha(4, CH.map((k) => `Rótulo ${k}`)), linha(5, CH.map(() => "")), linha(6, CH.map(() => "obrigatório")),
    linha(7, extra(["MLB111", "SKU-A", "Vela Rosa", 10, 9.9, "Ativo", "Clássico", "Velas"])),
    linha(8, extra(["MLB222", "SKU-B", "Prato & Taça", 3, 24.9, "Ativo", "Premium", "Pratos"]))];
  if (tresLinhas) rows.push(linha(9, extra(["MLB333", "SKU-C", "Vela Azul", 5, 12.9, "Ativo", "Clássico", "Velas"])));
  for (let i = 6; i < rows.length; i++) rows[i] = rows[i].replace("</row>", `<c r="Y${i + 1}"><f>INDIRECT(&quot;Y${i + 1}&quot;)</f></c></row>`);
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:Y${rows.length}"/><cols><col min="1" max="1" width="18" customWidth="1"/></cols><sheetData>${rows.join("")}</sheetData><mergeCells count="1"><mergeCell ref="I7:J1000"/></mergeCells><dataValidations count="1"><dataValidation type="list" sqref="F7:F1000"><formula1>dropdown_options_hidden!$A$1:$A$2</formula1></dataValidation></dataValidations></worksheet>`;
  const simples = (vals: string[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${vals.map((v, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>${s(v)}</v></c></row>`).join("")}</sheetData></worksheet>`;
  const ajuda = simples(["Como usar"]), hidden = simples(["meta"]), dd = simples(condicoes ? ["Ativo", "Inativo", "Aceita", "Não aceito"] : ["Ativo", "Inativo"]);
  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${ss.length}" uniqueCount="${ss.length}">${ss.map((t) => `<si><t>${t.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`;
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${[1, 2, 3, 4].map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets><sheet name="Anúncios" sheetId="1" r:id="rId1"/><sheet name="Ajuda" sheetId="2" r:id="rId2"/><sheet name="hidden" sheetId="3" state="hidden" r:id="rId3"/><sheet name="dropdown_options_hidden" sheetId="4" state="hidden" r:id="rId4"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3, 4].map((i) => `<Relationship Id="rId${i}" Type="${R}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rId5" Type="${R}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId6" Type="${R}/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts><fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet1),
    "xl/worksheets/sheet2.xml": strToU8(ajuda), "xl/worksheets/sheet3.xml": strToU8(hidden), "xl/worksheets/sheet4.xml": strToU8(dd),
    "xl/sharedStrings.xml": strToU8(sst),
  });
}
