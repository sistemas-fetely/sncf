import { verificarFluxoIdempotencia } from "../_shared/resend-idempotencia-fixture.ts";

Deno.test("Comissão: lembrete HTTP usa o carimbo novo, não a data do lembrete anterior", () => verificarFluxoIdempotencia({
  importar: () => import("./index.ts"), corpo: { extrato_id: "00000000-0000-4000-8000-000000000001", cobranca: true, force: true },
  base: "comissao-lembrete-00000000-0000-4000-8000-000000000001",
  consultar: table => {
    switch (table) {
      case "comissao_extrato": return { vendedor_id: "test-vendedor", valor_total: 100, competencia: "2026-11-01", competencia_apuracao: "2026-10-01", pagar_ate: "2026-11-15", detalhe: [], enviado_em: "2026-11-01T00:00:00Z", ultimo_lembrete_em: "2026-11-10T00:00:00Z" };
      case "vw_comissao_fila": return { fase: "aguardando_documento", prazo: "2026-11-10" };
      case "vendedores": return { nome_exibicao: "Representante teste", email_contato: "representante@example.test" };
      default: throw new Error(`Consulta inesperada ${table}`);
    }
  },
}));