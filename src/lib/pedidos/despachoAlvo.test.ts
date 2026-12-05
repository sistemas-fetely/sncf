import { describe, expect, it } from "vitest";
import { avisoFreteNaoChega, textoDespacho, tomDespacho, tooltipDespacho } from "./despachoAlvo";

const sedex = { despachar_ate: "2026-12-08", despacho_rotulo: "despachar", despacho_situacao: "ok", despacho_servico: "sedex", despacho_prazo_dias: 1 };

describe("despacho alvo (texto do que o banco calculou)", () => {
  it("SEDEX 1 dia: despachar até + tooltip", () => {
    expect(textoDespacho(sedex, "2026-12-09")).toBe("despachar até 08/12");
    expect(tooltipDespacho(sedex, "2026-12-09")).toBe("Cliente espera receber em 09/12 · frete SEDEX 1 dia útil");
  });
  it("PAC 5 dias: plural", () => {
    expect(tooltipDespacho({ ...sedex, despacho_servico: "pac", despacho_prazo_dias: 5 }, "2026-12-29")).toBe("Cliente espera receber em 29/12 · frete PAC 5 dias úteis");
  });
  it("retirada: separar até", () => {
    expect(textoDespacho({ despachar_ate: "2026-12-15", despacho_rotulo: "separar", despacho_situacao: "ok" }, "2026-12-15", true)).toBe("Separar até 15/12");
  });
  it("sem prazo do frete: mostra a espera, tom neutro", () => {
    const d = { despachar_ate: null, despacho_rotulo: "despachar", despacho_motivo_sem_data: "sem prazo do frete contratado" };
    expect(textoDespacho(d, "2026-12-15")).toBe("espera 15/12 · sem prazo do frete");
    expect(tomDespacho(d)).toBe("normal");
  });
  it("tons: hoje = atenção, atrasado = erro", () => {
    expect(tomDespacho({ despacho_situacao: "hoje" })).toBe("atencao");
    expect(tomDespacho({ despacho_situacao: "atrasado" })).toBe("erro");
  });
  it("aviso quando o frete não chega a tempo, sem aviso quando chega", () => {
    expect(avisoFreteNaoChega({ ...sedex, despachar_ate: "2026-12-04" }, "2026-12-07", "2026-12-05")).toBe("Com SEDEX o pedido não chega até 07/12. Considere outro frete.");
    expect(avisoFreteNaoChega(sedex, "2026-12-09", "2026-12-05")).toBeNull();
  });
});
