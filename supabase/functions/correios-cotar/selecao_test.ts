import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { servicosDaVenda } from "./selecao.ts";
const dim = [
  { codigo_servico: "03204", rotulo: "SEDEX Hoje", oferece_venda: false },
  { codigo_servico: "03220", rotulo: "SEDEX", oferece_venda: true },
  { codigo_servico: "03298", rotulo: "PAC", oferece_venda: true },
];
Deno.test("sem lista explícita não cota serviço com oferece_venda=false", () => {
  assertEquals(servicosDaVenda(dim, undefined), { ok: true, codigos: ["03220", "03298"] });
});
Deno.test("pedido explícito de serviço fora da venda falha alto", () => {
  assertEquals(servicosDaVenda(dim, ["03220", "03204"]), { ok: false, erro: "Serviço SEDEX Hoje não é oferecido na venda" });
  assertEquals(servicosDaVenda(dim, ["03220"]), { ok: true, codigos: ["03220"] });
});
