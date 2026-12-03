import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { linhaDocumentoMultiplo } from "./documentos-multiplos.ts";
import { pastaDocumento } from "./entrada.ts";
import { tipoFaltante } from "./cobertura.ts";

const cce = { nome: "Cartas de correção (CC-e) das NFs de saída", pasta: "cce" };

Deno.test("manifesto CC-e: com arquivos mostra a quantidade", () => {
  const l = linhaDocumentoMultiplo(cce, 3, null);
  assertEquals(l.estado, "arquivos");
  assertEquals(l.texto, "Cartas de correção (CC-e): 3 arquivos");
  assertEquals(linhaDocumentoMultiplo(cce, 1, null).texto, "Cartas de correção (CC-e): 1 arquivo");
});
Deno.test("manifesto CC-e: não houve no mês com quem e quando", () => {
  const l = linhaDocumentoMultiplo(cce, 0, { declarado_por_nome: "Eva", declarado_em: "2026-12-03T12:00:00Z" });
  assertEquals(l.estado, "sem_ocorrencia");
  assertEquals(l.texto, "Cartas de correção (CC-e): não houve no mês (declarado por Eva em 03/12)");
});
Deno.test("manifesto CC-e: sem arquivo nem declaração é faltante", () => {
  assertEquals(linhaDocumentoMultiplo(cce, 0, null).estado, "faltante");
});
Deno.test("arquivo prevalece sobre declaração antiga", () => {
  assertEquals(linhaDocumentoMultiplo(cce, 2, { declarado_por_nome: "Eva", declarado_em: "2026-12-01" }).estado, "arquivos");
});
Deno.test("CC-e vai para 02_nfs_saida/cce e conta como documento esperado", () => {
  assertEquals(pastaDocumento("cce", null), "02_nfs_saida/cce");
  assertEquals(tipoFaltante("02_nfs_saida/cce"), "despesa");
});
