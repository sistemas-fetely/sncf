import { describe, expect, it } from "vitest";
import { AVISO_XPM_INSTRUCAO, avisoXpmInstrucao, instrucaoDaPonte, instrucoesPorPedido } from "./instrucaoJanela";

describe("instrução para expedição em todos os canais", () => {
  it("ponte FOP só manda instrução com texto", () => {
    expect(instrucaoDaPonte({ instrucao_expedicao: "  frágil  " })).toBe("frágil");
    expect(instrucaoDaPonte({ instrucao_expedicao: "   " })).toBeNull();
    expect(instrucaoDaPonte({})).toBeNull();
    expect(instrucaoDaPonte({ instrucao_expedicao: 5 })).toBeNull();
  });
  it("ícone só para pedidos com instrução", () => {
    const m = instrucoesPorPedido([{ id: "a", instrucao_expedicao: "Ligar antes" }, { id: "b", instrucao_expedicao: " " }, { id: "c", instrucao_expedicao: null }]);
    expect([...m.keys()]).toEqual(["a"]);
  });
  it("aviso XPM só quando aceito e com instrução", () => {
    expect(avisoXpmInstrucao("x", { editavel: true, motivo: null, xpm_aceito: true })).toBe(AVISO_XPM_INSTRUCAO);
    expect(avisoXpmInstrucao("x", { editavel: true, motivo: null, xpm_aceito: false })).toBeNull();
    expect(avisoXpmInstrucao("", { editavel: true, motivo: null, xpm_aceito: true })).toBeNull();
  });
});
