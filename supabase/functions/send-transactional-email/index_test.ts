import { verificarFluxoIdempotencia } from "../_shared/resend-idempotencia-fixture.ts";

Deno.test("Cobrança e pacote: fluxo real do handler usa assunto renderizado e carimbo estável (serviços simulados)", async t => {
  for (const modelo of ["link-cobranca", "boleto-safra", "regua-cobranca", "pacote-fiscal-contador"]) {
    await t.step(modelo, () => verificarFluxoIdempotencia({
      importar: () => import(`./index.ts?modelo=${modelo}`),
      corpo: { templateName: modelo, recipientEmail: "cliente@example.test", idempotencyKey: `${modelo}-registro-1`, templateData: { parceiro_nome: "Cliente teste", tipo: "PIX", valor: "R$ 100,00", pedido_id_externo: "PED-1184", numero_parcela: "1", total_parcelas: "1", vencimento: "10/12/2026", descricao_remessa: "Pacote 11/2026", assunto: "RETIFICAÇÃO — Título 1184", corpo: "Cobrança teste" } },
      base: `${modelo}-registro-1`,
      consultar: table => {
        switch (table) {
          case "suppressed_emails": return null;
          case "email_unsubscribe_tokens": return { token: "test-unsubscribe", used_at: null };
          default: throw new Error(`Consulta inesperada ${table}`);
        }
      },
    }));
  }
});