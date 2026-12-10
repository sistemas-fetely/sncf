import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { corrigirAreaDaAba } from "./relatorioLalamove";

describe("corrigirAreaDaAba", () => {
  it("lê linhas além do !ref declarado", () => {
    const ws: XLSX.WorkSheet = { "!ref": "A1:B8", A1: { t: "s", v: "x" }, A10: { t: "s", v: "ORDER ID" }, C22: { t: "s", v: "fim" } };
    corrigirAreaDaAba(ws);
    expect(ws["!ref"]).toBe("A1:C22");
    const linhas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
    expect(linhas.some((l) => l[0] === "ORDER ID")).toBe(true);
    expect(linhas).toHaveLength(22);
  });
});
