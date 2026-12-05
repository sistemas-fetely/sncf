import { describe, expect, it } from "vitest";
import { expectativaInvalidaNaCriacao, hojeSaoPaulo, tomExpectativa } from "./expectativaCliente";

const HOJE = "2026-12-05";
describe("tomExpectativa", () => {
  it("já passou e não entregue → erro", () => expect(tomExpectativa("2026-12-04", false, HOJE)).toBe("erro"));
  it("falta 1 dia ou menos e não entregue → atenção", () => {
    expect(tomExpectativa("2026-12-05", false, HOJE)).toBe("atencao");
    expect(tomExpectativa("2026-12-06", false, HOJE)).toBe("atencao");
  });
  it("mais de 1 dia → normal", () => expect(tomExpectativa("2026-12-07", false, HOJE)).toBe("normal"));
  it("entregue nunca alerta", () => expect(tomExpectativa("2026-12-01", true, HOJE)).toBe("normal"));
  it("sem data → nada", () => expect(tomExpectativa(null, false, HOJE)).toBeNull());
});
describe("criação", () => {
  it("recusa data passada e aceita hoje", () => {
    expect(expectativaInvalidaNaCriacao("2026-12-04", HOJE)).toBe(true);
    expect(expectativaInvalidaNaCriacao("2026-12-05", HOJE)).toBe(false);
  });
  it("hoje usa o fuso de São Paulo", () => expect(hojeSaoPaulo(new Date("2026-12-06T02:00:00Z"))).toBe("2026-12-05"));
});
