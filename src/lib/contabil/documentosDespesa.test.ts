import { describe, expect, it } from "vitest";
import { statusDocumentoEsperado, type DocDespesa } from "./documentosDespesa";

const doc = (competencia: string, tipo_id = "t1"): DocDespesa => ({ id: competencia, competencia, tipo_id, pasta: "consumo", storage_path: "x", nome_arquivo: "f.pdf", descricao: null });

describe("Documentos de despesa esperados", () => {
  it("mensal: documento de setembro não vale para outubro", () => {
    expect(statusDocumentoEsperado({ id: "t1", periodicidade: "mensal" }, [doc("2026-09-01")], "2026-10-01").enviado).toBe(false);
  });
  it("mensal: documento do próprio mês conta como enviado", () => {
    expect(statusDocumentoEsperado({ id: "t1", periodicidade: "mensal" }, [doc("2026-10-01")], "2026-10-01").enviado).toBe(true);
  });
  it("contrato vigente: enviado em setembro continua valendo em outubro", () => {
    expect(statusDocumentoEsperado({ id: "t1", periodicidade: "contrato_vigente" }, [doc("2026-09-01")], "2026-10-01").enviado).toBe(true);
  });
  it("contrato vigente: enviado em novembro não vale para outubro", () => {
    expect(statusDocumentoEsperado({ id: "t1", periodicidade: "contrato_vigente" }, [doc("2026-11-01")], "2026-10-01").enviado).toBe(false);
  });
});

describe("Documento esperado com vários arquivos (CC-e)", () => {
  const t = { id: "t1", periodicidade: "mensal", multiplos_arquivos: true };
  const so = { tipo_id: "t1", competencia: "2026-11-01", declarado_por: "u", declarado_em: "2026-12-03T10:00:00Z" };
  it("todos os vigentes do mês contam", () => {
    const r = statusDocumentoEsperado(t, [doc("2026-11-01"), { ...doc("2026-11-01"), id: "b" }, doc("2026-10-01")], "2026-11-01");
    expect(r.arquivos).toHaveLength(2); expect(r.enviado).toBe(true);
  });
  it("não houve no mês satisfaz sem arquivo", () => {
    const r = statusDocumentoEsperado(t, [], "2026-11-01", [so]);
    expect(r.enviado).toBe(true); expect(r.semOcorrencia).not.toBeNull();
  });
  it("arquivo prevalece sobre a declaração", () => {
    expect(statusDocumentoEsperado(t, [doc("2026-11-01")], "2026-11-01", [so]).semOcorrencia).toBeNull();
  });
  it("sem arquivo nem declaração falta", () => {
    expect(statusDocumentoEsperado(t, [], "2026-11-01", [{ ...so, competencia: "2026-10-01" }]).enviado).toBe(false);
  });
});
