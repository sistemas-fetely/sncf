import { assertEquals } from "jsr:@std/assert@1";
import { planejarPadronizacao } from "./padronizacao.ts";
import { aplicarAlteracoes, lerValores } from "./celulas.ts";
import { planilhaExemplo } from "./fixture.ts";

const base = { nome_comercial: "Vela", colecao: null, linha: null, cor: null, qtd_kit: null, tamanho_numero: null };
Deno.test("padronização: troca só o que difere; texto padrão nunca sobrescreve o ML", () => {
  const produtos = new Map([["A", { ...base, descricao_produto: "♻️ Reciclável\nCor → Rosa" }], ["B", { ...base, descricao_produto: "Igual" }], ["C", { ...base, descricao_produto: null }]]);
  const atuais = new Map([["M1", { DESCRIPTION: "velha", LOCAL_PICKUP: "Aceita" }], ["M2", { DESCRIPTION: "Igual\r\n", LOCAL_PICKUP: "Não aceito" }], ["M3", { DESCRIPTION: "manual", LOCAL_PICKUP: null }], ["M4", { DESCRIPTION: null, LOCAL_PICKUP: "Não aceito" }]]);
  const r = planejarPadronizacao([{ mlb: "M1", linha: 7, sku: "A" }, { mlb: "M2", linha: 8, sku: "B" }, { mlb: "M3", linha: 9, sku: "C" }, { mlb: "M4", linha: 10, sku: "Z" }], produtos, atuais, { descricao: true, retirada: true });
  assertEquals(r.contagem, { anuncios: 4, descricao: 1, descricao_igual: 1, sem_catalogo: 1, sem_produto: 1, retirada: 2, retirada_igual: 2 });
  assertEquals(r.alteracoes.map((a) => [a.mlb, a.campo, a.valor]), [["M1", "DESCRIPTION", "Reciclável\nCor: Rosa"], ["M1", "LOCAL_PICKUP", "Não aceito"], ["M3", "LOCAL_PICKUP", "Não aceito"]]);
});
Deno.test("gerador grava DESCRIPTION com quebras e LOCAL_PICKUP só com valor do dropdown, mantendo só as linhas alteradas", () => {
  const orig = planilhaExemplo([], true, true);
  const texto = "*Kit* — 6 un.\nPapel & cor: Rosa";
  const r = aplicarAlteracoes(orig, [{ mlb: "MLB111", campo: "DESCRIPTION", valor: texto, linha: 7 }, { mlb: "MLB333", campo: "LOCAL_PICKUP", valor: "Não aceito", linha: 9 }], new Set(), new Set(["Não aceito"]));
  assertEquals(r.linhas_mantidas, [7, 9]);
  const v = lerValores(r.bytes, [{ mlb: "MLB111", linha: 7 }, { mlb: "MLB333", linha: 9 }], ["DESCRIPTION", "LOCAL_PICKUP"]);
  assertEquals(v.get("MLB111"), { DESCRIPTION: texto, LOCAL_PICKUP: "Aceita" });
  assertEquals(v.get("MLB333")?.LOCAL_PICKUP, "Não aceito");
  let erro = ""; try { aplicarAlteracoes(orig, [{ mlb: "MLB111", campo: "LOCAL_PICKUP", valor: "Aceita", linha: 7 }], new Set(), new Set(["Não aceito"])); } catch (e) { erro = (e as Error).message; }
  assertEquals(erro.includes('retirada "Aceita"'), true);
});

import { conferirAlteracoes } from "../ml-planilha-ler/conferencia.ts";
Deno.test("conferência confirma descrição (fim de linha do ML) e retirada", () => {
  const r = conferirAlteracoes([{ mlb: "M1", campo: "DESCRIPTION", valor: "A\nB", status: "pedida" }, { mlb: "M1", campo: "LOCAL_PICKUP", valor: "Não aceito", status: "pedida" }],
    new Map([["M1", { mlb: "M1", preco: 1, estado: "Ativo", descricao: "A\r\nB", retirada: "Aceita" }]]));
  assertEquals(r.map((x) => x.status), ["confirmada", "nao_confirmada"]);
});

import { anunciosDaPlanilha } from "./celulas.ts";
Deno.test("anúncios lidos do próprio arquivo, com linha real, SKU e valores atuais", () => {
  const r = anunciosDaPlanilha(planilhaExemplo([], true, true), ["DESCRIPTION", "LOCAL_PICKUP"]);
  assertEquals(r.map((x) => [x.mlb, x.linha, x.sku, x.valores.LOCAL_PICKUP]), [["MLB111", 7, "SKU-A", "Aceita"], ["MLB222", 8, "SKU-B", "Aceita"], ["MLB333", 9, "SKU-C", "Aceita"]]);
});
