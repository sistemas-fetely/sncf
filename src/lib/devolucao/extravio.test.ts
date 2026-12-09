import { describe, expect, it } from "vitest";
import { podeDeclararExtravio, type EstadoExtravio } from "@/components/devolucao/ExtravioDevolucao";

const base: EstadoExtravio = { status: "aberta", recebido_em: null, fiscal_acao: "nf_devolucao", extravio_em: null, extravio_motivo: null,
  nf_perda_status: null, nf_perda_numero: null, nf_perda_erro: null, emitente: "fetely", admin: true };

describe("Declarar extravio — visibilidade", () => {
  it("aparece para admin, não recebida, NF de devolução emitida pela Fetely", () => expect(podeDeclararExtravio(base)).toBe(true));
  it("some se já recebida", () => expect(podeDeclararExtravio({ ...base, recebido_em: "2026-12-09T10:00:00Z" })).toBe(false));
  it("some se encerrada ou cancelada", () => {
    expect(podeDeclararExtravio({ ...base, status: "encerrada" })).toBe(false);
    expect(podeDeclararExtravio({ ...base, status: "cancelada" })).toBe(false);
  });
  it("some se a ação fiscal não é NF de devolução", () => expect(podeDeclararExtravio({ ...base, fiscal_acao: "nota_credito" })).toBe(false));
  it("some se quem emite é o cliente", () => expect(podeDeclararExtravio({ ...base, emitente: "cliente" })).toBe(false));
  it("some para quem não é admin", () => expect(podeDeclararExtravio({ ...base, admin: false })).toBe(false));
  it("some se o extravio já foi declarado", () => expect(podeDeclararExtravio({ ...base, extravio_em: "2026-12-09T10:00:00Z" })).toBe(false));
});
