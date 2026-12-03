import { assertEquals, assertFalse } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { decidirDestinoNf, ERRO_CODIGO_EXPEDICAO_DIVERGENTE } from "./destino.ts";

Deno.test("reenvio com NF autorizada antes da substituição só pode sair no código novo", () => {
  const autorizadaAntes = decidirDestinoNf("SHP-1423", "SHP-1423", true);
  assertFalse(autorizadaAntes.podeEnviar);
  assertEquals(autorizadaAntes.statusFila, "aguardando_xpm");
  assertEquals(autorizadaAntes.motivo?.startsWith(ERRO_CODIGO_EXPEDICAO_DIVERGENTE), true);

  const substituidaSemAceite = decidirDestinoNf("SHP-1423", null, false);
  assertFalse(substituidaSemAceite.podeEnviar);
  assertEquals(substituidaSemAceite.statusFila, "aguardando_xpm");

  const filaAntigaAposAceite = decidirDestinoNf("SHP-1423", "SHP-1423-R2", false);
  assertFalse(filaAntigaAposAceite.podeEnviar);
  assertEquals(filaAntigaAposAceite.expedicaoCodigo, "SHP-1423-R2");
  assertEquals(filaAntigaAposAceite.statusFila, "erro");

  const filaReapontada = decidirDestinoNf("SHP-1423-R2", "SHP-1423-R2", false);
  assertEquals(filaReapontada.podeEnviar, true);
  assertEquals(filaReapontada.expedicaoCodigo, "SHP-1423-R2");
});

Deno.test("reenvio com NF autorizada depois da substituição sai direto no código novo", () => {
  const decisao = decidirDestinoNf("SHP-1423-R2", "SHP-1423-R2", false);
  assertEquals(decisao, { podeEnviar: true, expedicaoCodigo: "SHP-1423-R2", statusFila: null, motivo: null });
});

Deno.test("NF comum sem divergência mantém o envio", () => {
  assertEquals(decidirDestinoNf("SHP-1500", "SHP-1500", false).podeEnviar, true);
});
