import { describe, expect, it } from "vitest";
import { extrairCep, lerNumero, lerRelatorioLalamove, separarNovas, type Celula } from "./relatorioLalamove";

const CAB = ["ORDER ID", "ORDER TIME", "PICK UP TIME", "COMPLETED TIME", "STATUS", "VEHICLE TYPE", "CITY",
  "PICK UP ADDRESS", "DROP OFF ADDRESS", "DISTANCE (KM)", "NUMBER OF STOPS", "DELIVERY FEE", "COUPON",
  "PRIORITY FEE", "SAVER DISCOUNT", "PRICE ADJUSTMENT (CS)", "SPECIAL REQUEST - HELP BUY", "TOTAL PRICE", "ORDER REMARK"];

const fixture = (): Celula[][] => [
  ["Lalamove Business Report"],
  ["Date Range", "2026-11-01 - 2026-11-30"],
  [],
  CAB,
  ["3641649806264460014", "2026-11-03 14:22:10", "2026-11-03 14:40", "2026-11-03 15:05", "COMPLETED", "LalaGo", "São Paulo",
    "Av. Marquês de São Vicente, 576 - 01139-000", "Rua Periquito, 225 - Vila Uberabinha, São Paulo - SP, 04514,050",
    "7,8", 1, "25,90", "5,00", "4", "-1,50", "-2", "3", "24,40", "VD-0196 apto 121"],
  ["3641059384215433713", "2026-11-04 10:00", null, null, "CANCELLED", "Car Hatchback", "São Paulo",
    "Origem", "Rua Edson, 640, 04618-032", "3", 1, "", "", "", "", "", "", "6,00", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "30,40", ""],
  ["Total", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "30,40", ""],
];

describe("lerRelatorioLalamove", () => {
  it("acha cabeçalho pela linha ORDER ID e o período no Date Range", () => {
    const r = lerRelatorioLalamove(fixture());
    expect(r.erros).toEqual([]);
    expect(r.periodo).toEqual({ ini: "2026-11-01", fim: "2026-11-30" });
    expect(r.corridas.map((c) => c.codigo_externo)).toEqual(["3641649806264460014", "3641059384215433713"]);
  });
  it("ignora rodapé de totais", () => {
    const r = lerRelatorioLalamove(fixture());
    expect(r.ignoradas.map((i) => i.linha)).toEqual([7, 8]);
  });
  it("extrai CEP com vírgula e com hífen", () => {
    const [a, b] = lerRelatorioLalamove(fixture()).corridas;
    expect(a.destino_cep).toBe("04514050");
    expect(b.destino_cep).toBe("04618032");
    expect(extrairCep("Rua X, 10, 04516,010")).toBe("04516010");
    expect(extrairCep("Rua X, 10, 04516-010")).toBe("04516010");
    expect(extrairCep("Rua X, 225")).toBeNull();
  });
  it("custo positivo e desconto negativo, total sempre positivo", () => {
    const [a, b] = lerRelatorioLalamove(fixture()).corridas;
    expect(a.componentes).toEqual({
      delivery_fee: 25.9, coupon: -5, priority_fee: 4, saver_discount: -1.5, price_adjustment_cs: -2,
      special_request_help_buy: 3,
    });
    expect(a.valor_total).toBe(24.4);
    expect(a.distancia_km).toBe(7.8);
    expect(a.status).toBe("concluida");
    expect(a.criada_em).toBe("2026-11-03T14:22:10-03:00");
    expect(a.concluida_em).toBe("2026-11-03T15:05:00-03:00");
    expect(b.status).toBe("cancelada");
    expect(b.cancelada_em).toBe("2026-11-04T10:00:00-03:00");
    expect(b.valor_total).toBe(6);
  });
  it("sem linha ORDER ID devolve erro de cabeçalho", () => {
    expect(lerRelatorioLalamove([["x"], ["y"]]).erros[0]).toMatch(/ORDER ID/);
  });
  it("lê números BR e US", () => {
    expect(lerNumero("R$ 1.234,56")).toBe(1234.56);
    expect(lerNumero("1,234.56")).toBe(1234.56);
    expect(lerNumero("-5,00")).toBe(-5);
  });
});

describe("separarNovas (idempotência)", () => {
  it("reimportar o mesmo arquivo dá zero novas", () => {
    const { corridas } = lerRelatorioLalamove(fixture());
    expect(separarNovas(corridas, [])).toEqual({ novas: 2, existentes: 0 });
    expect(separarNovas(corridas, corridas.map((c) => c.codigo_externo))).toEqual({ novas: 0, existentes: 2 });
  });
});

describe("lerRelatorioLalamove — formato real (aba Brazil)", () => {
  const CAB_REAL = ["ORDER ID", "ORDER STATUS", "CURRENCY", "FINAL CHARGE", "BUSINESS WALLET", "ONLINE PAYMENT", "CASH",
    "USER", "USER ID", "CREATED TIME", "PICKUP TIME", "COMPLETED TIME", "CANCELED TIME", "REFUND DATE", "SERVICE TYPE",
    "ORDER CITY", "ORDER PATH", "PICK-UP ADDRESSES", "MID-STOP / DROP-OFF ADDRESS", "DISTANCE (KM)", "NUMBER OF STOPS",
    "SPECIAL REQUEST ITEM", "ORDER REMARK", "ORDER CONTACT", "DRIVER ID", "DELIVERY FEE", "STARTING PRICE",
    "EXTRA MILEAGE PRICE", "SPECIAL REQUEST", "SPECIAL SERVICE", "PREMIUM FEE", "LARGE PACKAGE FEE", "COUPON",
    "PRIORITY FEE", "SURCHARGE FEE", "SAVER DISCOUNT", "ADD ON FEE", "ADDITIONAL STOP FEE", "VEHICLE SPECIFICATION",
    "PRICE ADJUSTMENT BY CS", "BOOKING FEE", "PREMIUM GOODS PROTECTION", "USER'S FEE", "TIME FEE", "CANCELLATION FEE"];
  const linha = (vals: Record<string, Celula>) => CAB_REAL.map((h) => vals[h] ?? "");
  const arquivo = (): Celula[][] => [
    ["Lalamove Business"], ["Account", "Fetely"], ["Date Range", "2026-11-01 - 2026-11-30"], [], [], [], [], [], [],
    CAB_REAL,
    linha({ "ORDER ID": "3624379405964636512", "ORDER STATUS": "COMPLETED", CURRENCY: "BRL", "FINAL CHARGE": "-40.49",
      "CREATED TIME": "2026-11-08 14:14:24", "PICKUP TIME": "2026-11-08 14:40:00", "COMPLETED TIME": "2026-11-08 15:20:00",
      "SERVICE TYPE": "Car Hatchback", "ORDER CITY": "São Paulo", "ORDER PATH": "A → B",
      "PICK-UP ADDRESSES": "Rua Exemplo, 100, Centro, São Paulo, SP, 01001,000, Brasil",
      "MID-STOP / DROP-OFF ADDRESS": "Av. Fictícia, 275 , apto 143 , Vila Teste, São Paulo , SP, 05311,000, Brasil",
      "DISTANCE (KM)": "12.3", "NUMBER OF STOPS": "1", "SPECIAL REQUEST ITEM": "Ajuda para carregar",
      "ORDER CONTACT": "Fulano", "DELIVERY FEE": "-47.63", COUPON: "7.14" }),
    linha({ "ORDER ID": "3624379405964636999", "ORDER STATUS": "COMPLETED", "FINAL CHARGE": "-30.00",
      "CREATED TIME": "2026-11-10 09:00:00", "SERVICE TYPE": "Motorcycle",
      "PICK-UP ADDRESSES": "Rua Exemplo, 100", "MID-STOP / DROP-OFF ADDRESS": "Rua B, 10, SP, 04516-010",
      "DELIVERY FEE": "-25.00", "PRIORITY FEE": "-5.00" }),
    [],
    ["Data in blue cells are premium features..."],
  ];

  it("lê período, corridas, sinais, CEP e ignora rodapé e texto", () => {
    const r = lerRelatorioLalamove(arquivo());
    expect(r.erros).toEqual([]);
    expect(r.periodo).toEqual({ ini: "2026-11-01", fim: "2026-11-30" });
    expect(r.corridas).toHaveLength(2);
    expect(r.ignoradas.map((i) => i.motivo)).toEqual(["rodapé/sem código"]);
    const [a, b] = r.corridas;
    expect(a.codigo_externo).toBe("3624379405964636512");
    expect(a.valor_total).toBe(40.49);
    expect(a.componentes).toEqual({ delivery_fee: 47.63, coupon: -7.14 });
    expect(a.destino_cep).toBe("05311000");
    expect(a.veiculo).toBe("Car Hatchback");
    expect(a.cidade).toBe("São Paulo");
    expect(a.origem_endereco).toContain("Rua Exemplo");
    const soma = (c: Record<string, number>) => Object.values(c).reduce((s, v) => s + v, 0);
    expect(soma(a.componentes)).toBeCloseTo(a.valor_total, 2);
    expect(b.componentes).toEqual({ delivery_fee: 25, priority_fee: 5 });
    expect(soma(b.componentes)).toBeCloseTo(b.valor_total, 2);
    expect(b.destino_cep).toBe("04516010");
  });
});
