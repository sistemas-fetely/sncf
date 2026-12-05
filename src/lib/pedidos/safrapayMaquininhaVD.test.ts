import { describe, expect, it } from "vitest";
import { agruparSafrapayVD, seloSafrapayVD } from "./safrapayMaquininhaVD";

const l = (pedido_id: string, situacao: string, nsu = "1") => ({ pedido_id, situacao, motivo: null, nsu, data_hora: null, valor_bruto: 10 });

describe("safrapayMaquininhaVD", () => {
  it("sem NSU: várias sugestões listadas, nenhuma escolhida, selo de encontrado", () => {
    const g = agruparSafrapayVD([l("a", "sugestao", "1"), l("a", "sugestao", "2")]);
    expect(g.get("a")?.sugestoes.map((s) => s.nsu)).toEqual(["1", "2"]);
    expect(g.get("a")?.pendencia).toBeNull();
    expect(seloSafrapayVD(g.get("a"))?.texto).toBe("pagamento encontrado na Safrapay");
  });
  it("valor divergente e NSU duplicado viram pendência com selo de atenção", () => {
    for (const s of ["valor_diverge", "nsu_duplicado"]) {
      const g = agruparSafrapayVD([l("b", s)]);
      expect(g.get("b")?.pendencia?.situacao).toBe(s);
      expect(seloSafrapayVD(g.get("b"))?.tom).toBe("atencao");
    }
  });
  it("NSU sem venda não ganha selo", () => {
    expect(seloSafrapayVD(agruparSafrapayVD([l("c", "nsu_sem_venda")]).get("c"))).toBeNull();
    expect(seloSafrapayVD(undefined)).toBeNull();
  });
});
