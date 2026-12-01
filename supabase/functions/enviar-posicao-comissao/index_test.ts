import { verificarFluxoIdempotencia } from "../_shared/resend-idempotencia-fixture.ts";

Deno.test("Posição de comissão: fluxo HTTP diferencia o reenvio pelo timestamp", () => verificarFluxoIdempotencia({
  importar: () => import("./index.ts"), corpo: { vendedor_ids: ["00000000-0000-4000-8000-000000000002"], competencia: "2026-11-01", force: true },
  base: "comissao-posicao-00000000-0000-4000-8000-000000000002-2026-11-01",
  consultar: table => {
    switch (table) {
      case "vw_comissao_posicao_viva": return { representante: "Representante teste", email_contato: "representante@example.test", carteira_total: 100, a_vencer: 100 };
      case "comissao_posicao_envio": return null;
      case "comissao_extrato": return [];
      default: throw new Error(`Consulta inesperada ${table}`);
    }
  },
}));