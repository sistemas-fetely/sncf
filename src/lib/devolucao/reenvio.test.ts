import { describe, expect, it } from "vitest";
import { ENDERECO_VAZIO, podeEditarEnderecoReenvio, podeForcarReenvio, podeGerarNfReenvio, validarEnderecoReenvio } from "./reenvio";

const ok = { ...ENDERECO_VAZIO, logradouro: "Rua A", numero: "10", bairro: "Centro", cidade: "Natal", uf: "rn", cep: "59035-060" };

describe("reenvio de devolução", () => {
  it("endereço completo passa; sem número, CEP curto ou UF inválida é recusado", () => {
    expect(validarEnderecoReenvio(ok)).toBeNull();
    expect(validarEnderecoReenvio({ ...ok, numero: " " })).not.toBeNull();
    expect(validarEnderecoReenvio({ ...ok, cep: "5903" })).not.toBeNull();
    expect(validarEnderecoReenvio({ ...ok, uf: "RNN" })).not.toBeNull();
  });
  it("endereço só muda antes de existir NF de reenvio", () => {
    expect(podeEditarEnderecoReenvio(null)).toBe(true);
    expect(podeEditarEnderecoReenvio("erro")).toBe(true);
    expect(podeEditarEnderecoReenvio("rascunho")).toBe(false);
    expect(podeEditarEnderecoReenvio("autorizada")).toBe(false);
  });
  it("NF de reenvio só com etapa pronta (ou após erro); sem conferência não gera", () => {
    expect(podeGerarNfReenvio("pronto_gerar_nf")).toBe(true);
    expect(podeGerarNfReenvio("nf_erro")).toBe(true);
    expect(podeGerarNfReenvio("aguardando_conferencia")).toBe(false);
    expect(podeGerarNfReenvio("sem_endereco")).toBe(false);
  });
  it("forçar sem conferência é só do admin", () => {
    expect(podeForcarReenvio("aguardando_conferencia", true)).toBe(true);
    expect(podeForcarReenvio("aguardando_conferencia", false)).toBe(false);
    expect(podeForcarReenvio("pronto_gerar_nf", true)).toBe(false);
  });
});
