import { assertEquals } from "jsr:@std/assert@1";
import { descricaoMl, limparDescricaoMl, mesmaDescricao } from "./descricao.ts";

Deno.test("remove emoji com o espaço que sobra, inclusive o seletor FE0F", () => {
  assertEquals(limparDescricaoMl("♻️ Reciclável e lindo"), "Reciclável e lindo");
  assertEquals(limparDescricaoMl("Festa 🎉 perfeita"), "Festa perfeita");
  assertEquals(limparDescricaoMl("Festa 🎉 → já"), "Festa: já");
  assertEquals(limparDescricaoMl("Brilho ✨\n*Item* — único"), "Brilho\n*Item* — único");
});
Deno.test("troca setas por dois-pontos", () => {
  assertEquals(limparDescricaoMl("Cor → Rosa"), "Cor: Rosa");
  assertEquals(limparDescricaoMl("A ⇒ B ← C ↔ D"), "A: B: C: D");
  assertEquals(limparDescricaoMl("Medidas →\n10 cm"), "Medidas:\n10 cm");
});
Deno.test("não altera quebras, asteriscos, travessões, acentos nem erros de digitação", () => {
  const t = "**Kit** — 6 unidades\n- Pratos de papél\nAção™ ®";
  assertEquals(limparDescricaoMl(t), t);
});
Deno.test("fonte: catálogo quando preenchido, senão texto padrão", () => {
  const base = { nome_comercial: "Vela", colecao: null, linha: null, cor: "Rosa", qtd_kit: 1, tamanho_numero: null };
  assertEquals(descricaoMl({ ...base, descricao_produto: " 🎂 Vela → festa " }), { texto: "Vela: festa", origem: "catalogo" });
  assertEquals(descricaoMl({ ...base, descricao_produto: "  " }), { texto: "Vela.\nCor: Rosa.\nQuantidade: 1 unidade.", origem: "padrao" });
});
Deno.test("comparação ignora só fim de linha e pontas", () => {
  assertEquals(mesmaDescricao("A\r\nB ", "A\nB"), true);
  assertEquals(mesmaDescricao("A B", "A  B"), false);
});
Deno.test("seta ASCII -> vira dois-pontos; · • “ ” ’ — – ficam", () => {
  assertEquals(limparDescricaoMl("Cor -> Rosa"), "Cor: Rosa");
  const t = "• Item · “Festa” d’água — 10–12 *cm*";
  assertEquals(limparDescricaoMl(t), t);
});
Deno.test("bloco técnico depois da comercial ou do padrão", () => {
  const base = { nome_comercial: "Vela", colecao: null, linha: null, cor: null, qtd_kit: null, tamanho_numero: null };
  assertEquals(descricaoMl({ ...base, descricao_produto: "Linda 🎉", descricao_tecnica: "Altura -> 5 cm" }),
    { texto: "Linda\n\nInformações técnicas:\nAltura: 5 cm", origem: "catalogo" });
  assertEquals(descricaoMl({ ...base, descricao_produto: null, descricao_tecnica: "Parafina" }),
    { texto: "Vela.\n\nInformações técnicas:\nParafina", origem: "catalogo" });
  assertEquals(descricaoMl({ ...base, descricao_produto: null, descricao_tecnica: " " }), { texto: "Vela.", origem: "padrao" });
});
