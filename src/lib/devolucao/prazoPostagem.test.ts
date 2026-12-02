import { describe, expect, it } from "vitest";
import { estadoPostagem, etapaAtual } from "./prazoPostagem";

const base = { reversa_origem: "correios", rastreio_status: null, dias_desde: 0 };
describe("estadoPostagem", () => {
  it("reversa sem status antes do prazo: aguardando, não vencido", () => {
    expect(estadoPostagem({ ...base, dias_desde: 29 }, 30)).toEqual({ aguardando: true, vencido: false, dias: 29 });
  });
  it("no dia do prazo (30) já está vencido", () => {
    expect(estadoPostagem({ ...base, dias_desde: 30 }, 30).vencido).toBe(true);
  });
  it("postada (com status) ou sem reversa não aguarda", () => {
    expect(estadoPostagem({ ...base, rastreio_status: "Objeto postado", dias_desde: 40 }, 30).aguardando).toBe(false);
    expect(estadoPostagem({ ...base, reversa_origem: null, dias_desde: 40 }, 30).vencido).toBe(false);
  });
  it("recebida não vence; prazo desconhecido não vence", () => {
    expect(estadoPostagem({ ...base, dias_desde: 40, e3_recebida: true }, 30).vencido).toBe(false);
    expect(estadoPostagem({ ...base, dias_desde: 40 }, null).vencido).toBe(false);
  });
});
describe("etapaAtual", () => {
  it("pula etapas feitas e não aplicáveis", () => {
    expect(etapaAtual([{ feito: true, naoAplica: false }, { feito: false, naoAplica: true }, { feito: false, naoAplica: false }])).toBe(2);
    expect(etapaAtual([{ feito: true, naoAplica: false }])).toBe(-1);
  });
});

import { statusEtiqueta } from "./prazoPostagem";
describe("statusEtiqueta", () => {
  const agora = new Date("2026-12-02T03:00:00Z");
  it("sem consulta mantém a dedução", () => expect(statusEtiqueta({}, agora)).toBeNull());
  it("expirada usa o prazo e destaca", () => {
    const s = statusEtiqueta({ reversa_status: "Expirado", reversa_prazo_postagem: "2026-11-21", reversa_status_em: "2026-11-22T03:09:29Z", reversa_consultado_em: "2026-12-02T02:50:00Z" }, agora)!;
    expect(s).toMatchObject({ texto: "Expirada em 21/11 — cliente não postou", expirada: true, destaque: true, consultado: "10 min" });
  });
  it("pré-postada aguarda com vencimento", () =>
    expect(statusEtiqueta({ reversa_status: "Pré-postado", reversa_prazo_postagem: "2026-12-20", reversa_consultado_em: "2026-12-02T01:00:00Z" }, agora)!.texto).toBe("Aguardando postagem · vence 20/12"));
  it("pré-postagem Postado conta como postada mesmo sem SRO", () => {
    expect(estadoPostagem({ ...base, dias_desde: 40, reversa_status_cod: 3 }, 30)).toMatchObject({ aguardando: false, vencido: false });
    expect(estadoPostagem({ ...base, dias_desde: 40, reversa_status: "Postado" }, 30).vencido).toBe(false);
    expect(estadoPostagem({ ...base, dias_desde: 40, reversa_status_cod: 4, reversa_status: "Expirado" }, 30).vencido).toBe(true);
  });
});
