import { describe, it, expect } from "vitest";
import { ordenarFila, ordenarDespachoPorStatus, seloCorte, contaARegistrar } from "./prioridadeMesa";

describe("prioridade da Mesa SP", () => {
  it("fila por puxar_ate, nulos no fim, empate por recebido_em", () => {
    const r = ordenarFila([
      { id: "a", puxar_ate: null, recebido_em: "2026-12-10T08:00:00Z" },
      { id: "b", puxar_ate: "2026-12-10T15:00:00Z", recebido_em: "2026-12-10T09:00:00Z" },
      { id: "c", puxar_ate: "2026-12-10T14:30:00Z", recebido_em: "2026-12-10T10:00:00Z" },
      { id: "d", puxar_ate: "2026-12-10T15:00:00Z", recebido_em: "2026-12-10T07:00:00Z" },
    ]);
    expect(r.map((p) => p.id)).toEqual(["c", "d", "b", "a"]);
  });
  it("despacho: não fechou, registrar, fecha sozinho; liberado antes do bloqueado no mesmo status", () => {
    const r = ordenarDespachoPorStatus([
      { id: "s", despacho_status: "fecha_sozinho" },
      { id: "rb", despacho_status: "precisa_registrar", postagem_bloqueada: true },
      { id: "rl", despacho_status: "precisa_registrar", liberado_para_postar: true },
      { id: "n", despacho_status: "nao_fechou" },
    ]);
    expect(r.map((p) => p.id)).toEqual(["n", "rl", "rb", "s"]);
    expect(contaARegistrar(r)).toBe(3);
  });
  it("selo de corte: hoje com cor pelo puxar_ate; outro dia não mostra", () => {
    // 13:00 SP = 16:00Z; puxar_ate 11:30 SP = 14:30Z
    const p = { corte_em: "2026-12-10T16:00:00Z", puxar_ate: "2026-12-10T14:30:00Z" };
    expect(seloCorte(p, new Date("2026-12-10T14:50:00Z"), "Correios")).toEqual({ texto: "Correios · corte 13:00 · faltam 1h10", estado: "destructive" });
    expect(seloCorte(p, new Date("2026-12-10T14:00:00Z"), "Correios")?.estado).toBe("warning");
    expect(seloCorte(p, new Date("2026-12-10T12:00:00Z"), "Correios")?.estado).toBe("muted");
    expect(seloCorte({ ...p, corte_flexivel: true }, new Date("2026-12-10T12:00:00Z"), "Frete Fetely")?.texto).toContain("ideal até 13:00");
    expect(seloCorte(p, new Date("2026-12-09T12:00:00Z"), "Correios")).toBeNull();
  });
});
