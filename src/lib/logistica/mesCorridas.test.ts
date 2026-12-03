import { describe, expect, it } from "vitest";
import { mesInicialCorridas } from "./mesCorridas";

describe("mesInicialCorridas", () => {
  it("abre no mês da corrida mais recente, não no mês atual vazio", () => {
    expect(mesInicialCorridas("2026-11-28T18:00:00-03:00", new Date("2026-12-03T12:00:00Z"))).toBe("2026-11");
  });

  it("usa o mês de São Paulo na virada do mês", () => {
    expect(mesInicialCorridas("2026-12-01T02:00:00Z")).toBe("2026-11");
  });

  it("usa o mês atual quando ainda não há corridas", () => {
    expect(mesInicialCorridas(null, new Date("2026-12-03T12:00:00Z"))).toBe("2026-12");
  });
});
