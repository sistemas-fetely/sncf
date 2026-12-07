import { describe, expect, it } from "vitest";
import { rotuloTransportadoraVD } from "./rotuloEntregaVD";

const servicos = [{ modo: "pac", servico: "PAC", rotulo: "PAC" }] as never;
describe("rótulo de entrega por transportadora", () => {
  it("nome e serviço", () => expect(rotuloTransportadoraVD(servicos, "Correios", "PAC")).toBe("Correios · PAC"));
  it("serviço fora da dimensão vem como veio", () => expect(rotuloTransportadoraVD(servicos, "Correios", "Mini")).toBe("Correios · Mini"));
  it("sem nome", () => expect(rotuloTransportadoraVD(servicos, null, "PAC")).toBe("Transportadora · PAC"));
  it("sem serviço", () => expect(rotuloTransportadoraVD(servicos, "Braspress SC", null)).toBe("Braspress SC"));
});
