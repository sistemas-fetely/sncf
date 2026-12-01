import { verificarFluxoIdempotencia } from "../_shared/resend-idempotencia-fixture.ts";

Deno.test("NF XPM: fluxo HTTP simulado repete a chave na tentativa e troca no reenvio", () => verificarFluxoIdempotencia({
  importar: () => import("./index.ts"), corpo: { fila_id: "test-fila" }, base: "nf-email-xpm-test-fila", contador: true,
  consultar: (table, tentativa) => {
    switch (table) {
      case "integracoes_config": return { ativo: true, config: { bucket: "contabil" } };
      case "nf_email_xpm_fila": return [{ id: "test-fila", nf_id: "test-nf", teste: false, tentativas: tentativa, enfileirado_em: "2026-11-30T00:00:00Z" }];
      case "nf_email_xpm_destinatario": return [{ email: "xpm@example.test" }];
      case "nfs_emitidas": return { id: "test-nf", numero: "001184", situacao: "autorizada", pedido_venda_id: "test-pedido", xml_storage_path: "nf.xml", pdf_storage_path: "nf.pdf" };
      case "pedidos": return { id_externo: "PED-1184" };
      default: throw new Error(`Consulta inesperada ${table}`);
    }
  },
}));