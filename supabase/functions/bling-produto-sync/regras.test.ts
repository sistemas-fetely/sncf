import { describe, expect, test } from "bun:test";
import { comparar, montarPatch, fotosDoBling, exigirEscrita, dentroDoFiltro, confirmarCodigo, confirmarAposPatch, decidirEnvioFotos, type Campo } from "./regras.ts";
import { innerConfirmado } from "./inner.ts";
const campos: Campo[] = [
  { campo: "pesoBruto", origem: "peso_g", destino: "pesoBruto", tipo: "numero", divisor: 1000 },
  { campo: "pesoLiquido", origem: "peso_g", destino: "pesoLiquido", tipo: "numero", divisor: 1000 },
  ...["altura", "largura", "profundidade"].map((c) => ({ campo: c, origem: `${c}_cm`, destino: `dimensoes.${c}`, tipo: "numero" as const })),
  { campo: "gtin", origem: "ean", destino: "gtin", tipo: "texto" },
  { campo: "gtinEmbalagem", origem: "dun", destino: "gtinEmbalagem", tipo: "texto" },
  { campo: "ncm", origem: "ncm", destino: "tributacao.ncm", tipo: "digitos" },
  { campo: "cest", origem: "cest", destino: "tributacao.cest", tipo: "digitos" },
  { campo: "marca", origem: "marca", destino: "marca", tipo: "texto" },
  { campo: "itensPorCaixa", origem: "inner_qtd", destino: "itensPorCaixa", tipo: "numero" },
];
describe("Cadastro SNCF → Bling F1", () => {
  test("massa envia fotos somente se o GET fresco tem zero fotos", () => {
    for (const acao of ["aplicar", "automatico"]) {
      expect(decidirEnvioFotos(acao, {})).toEqual({ status: "enviar", erro: null });
      expect(decidirEnvioFotos(acao, { midia: { imagens: { externas: [], internas: [], imagensURL: [] } } })).toEqual({ status: "enviar", erro: null });
    }
  });
  test("massa ignora uma ou mais fotos em qualquer fonte do Bling", () => {
    for (const acao of ["aplicar", "automatico"]) for (const fonte of ["externas", "internas", "imagensURL"]) for (const links of [[{ link: "a" }], [{ link: "a" }, { link: "b" }]]) {
      expect(decidirEnvioFotos(acao, { midia: { imagens: { [fonte]: links } } })).toEqual({
        status: "ignorado", erro: "Bling já tem fotos — envio em massa só preenche produto vazio; corrigir um a um.",
      });
    }
  });
  test("corrigir e previa mantêm fotos elegíveis mesmo com fotos existentes", () => {
    for (const acao of ["corrigir", "previa"]) expect(decidirEnvioFotos(acao, { midia: { imagens: { internas: [{ link: "a" }] } } })).toEqual({ status: "enviar", erro: null });
  });
  test("ignorar fotos deixa outros campos do SKU no PATCH", () => {
    const fonte = { fotos: ["nova1", "nova2"], marca: "Fetely" };
    const atual = { midia: { imagens: { internas: [{ link: "antiga" }] } } };
    const difs = comparar(fonte, atual, [...campos.filter((c) => c.campo === "marca"), { campo: "fotos", origem: "fotos", destino: "midia.imagens.externas", tipo: "fotos" }]);
    const decisao = decidirEnvioFotos("aplicar", atual);
    expect(montarPatch(difs.filter((d) => d.campo !== "fotos" || decisao.status === "enviar"), fonte)).toEqual({ marca: "Fetely" });
  });
  test("peso_g/1000 vai nos dois pesos em kg", () => { expect(montarPatch(comparar({ peso_g: 250 }, {}, campos))).toEqual({ pesoBruto: 0.25, pesoLiquido: 0.25 }); });
  test("dimensões completas em cm", () => { const fonte = { altura_cm: 12, largura_cm: 20, profundidade_cm: 3 }; expect(montarPatch(comparar(fonte, {}, campos), fonte)).toEqual({ dimensoes: { altura: 12, largura: 20, profundidade: 3, unidadeMedida: 1 } }); });
  test("EAN preserva zeros e mapeia para gtin", () => { expect(montarPatch(comparar({ ean: "0631911283932" }, {}, campos))).toEqual({ gtin: "0631911283932" }); });
  test("DUN mapeia para gtinEmbalagem", () => { expect(montarPatch(comparar({ dun: "10631911283939" }, {}, campos))).toEqual({ gtinEmbalagem: "10631911283939" }); });
  test("NCM normaliza sem pontos e fica dentro de tributacao", () => { expect(comparar({ ncm: "3406.00.00" }, { tributacao: { ncm: "34060000" } }, campos)).toEqual([]); expect(montarPatch(comparar({ ncm: "3406.00.00" }, {}, campos))).toEqual({ tributacao: { ncm: "34060000" } }); });
  test("CEST normaliza sem pontos", () => { expect(montarPatch(comparar({ cest: "28.001.00" }, {}, campos))).toEqual({ tributacao: { cest: "2800100" } }); });
  test("marca vai somente em marca", () => { expect(montarPatch(comparar({ marca: "Fetély" }, {}, campos))).toEqual({ marca: "Fetély" }); });
  test("inner confirmado 12 envia 12 e nunca múltiplo 6", () => { expect(montarPatch(comparar({ multiplos: 6, inner_qtd: 12, inner_confirmado: true }, {}, campos))).toEqual({ itensPorCaixa: 12 }); });
  test("inner maior que 1 é confirmado sem importação", () => { expect(innerConfirmado(24, false)).toBe(true); });
  test("inner 1 exige evidência da importação", () => { expect(innerConfirmado(1, false)).toBe(false); expect(innerConfirmado(1, true)).toBe(true); });
  test("inner não confirmado é ignorado", () => { expect(comparar({ inner_qtd: 1, inner_confirmado: false, multiplos: 24 }, { itensPorCaixa: 24 }, campos)).toEqual([]); });
  test("inner 1 confirmado pode substituir 24", () => { expect(montarPatch(comparar({ inner_qtd: 1, inner_confirmado: true }, { itensPorCaixa: 24 }, campos))).toEqual({ itensPorCaixa: 1 }); });
  test("origem comercial é recusada mesmo se configurada", () => { expect(() => comparar({ multiplos: 6 }, {}, [{ campo: "itensPorCaixa", origem: "multiplos", destino: "itensPorCaixa", tipo: "numero" }])).toThrow("exige origem inner_qtd"); });
  test("inner ausente zero ou inválido nunca confirma", () => { for (const n of [null, 0, -1, 1.5, "x"]) expect(innerConfirmado(n, true)).toBe(false); });
  test("envio restrito a itensPorCaixa exclui cest e dimensões", () => { const i = comparar({ inner_qtd: 24, inner_confirmado: true, cest: "2800100", altura_cm: 2 }, {}, campos).filter((d) => dentroDoFiltro({ sku: "A", campo: d.campo }, { campos: ["itensPorCaixa"] })); expect(montarPatch(i)).toEqual({ itensPorCaixa: 24 }); });
  test("vazio/nulo/zero nunca apagam Bling", () => { for (const v of [null, "", "  ", 0, "0"]) expect(comparar(Object.fromEntries(campos.map((c) => [c.origem, v])), { pesoBruto: 12, gtin: "123" }, campos)).toEqual([]); });
  test("tolerância numérica 0,001", () => { expect(comparar({ peso_g: 1000 }, { pesoBruto: 1.001, pesoLiquido: 1.001 }, campos)).toEqual([]); expect(comparar({ peso_g: 1000 }, { pesoBruto: 1.002, pesoLiquido: 1 }, campos)).toHaveLength(1); });
  test("campos fora do motor nunca entram em PATCH", () => { expect(() => montarPatch([{ campo: "descricaoCurta", destino: "descricaoCurta", valor_sncf: "A", valor_bling: "B" }])).toThrow("fora do motor"); });
  test("escrita desligada impede aplicação", () => { expect(() => exigirEscrita({ escrita_habilitada: false })).toThrow("Nenhum produto foi enviado"); expect(() => exigirEscrita({ escrita_habilitada: true })).not.toThrow(); });
  test("21.2/6.9/3.1 iguais com unidade 2 divergem só em unidadeMedida", () => {
    const d = comparar({ altura_cm: 21.2, largura_cm: 6.9, profundidade_cm: 3.1 }, { dimensoes: { altura: 21.2, largura: 6.9, profundidade: 3.1, unidadeMedida: 2 } }, campos);
    expect(d).toEqual([{ campo: "unidadeMedida", destino: "dimensoes.unidadeMedida", valor_sncf: 1, valor_bling: 2 }]);
    expect(montarPatch(d, { altura_cm: 21.2, largura_cm: 6.9, profundidade_cm: 3.1 })).toEqual({ dimensoes: { altura: 21.2, largura: 6.9, profundidade: 3.1, unidadeMedida: 1 } });
  });
  test("dimensões iguais em cm não divergem", () => { expect(comparar({ altura_cm: 21.2, largura_cm: 6.9, profundidade_cm: 3.1 }, { dimensoes: { altura: 21.2, largura: 6.9, profundidade: 3.1, unidadeMedida: 1 } }, campos)).toEqual([]); });
  test("sem dimensão SNCF não altera unidade Bling", () => { expect(comparar({ altura_cm: 0, largura_cm: null, profundidade_cm: "" }, { dimensoes: { unidadeMedida: 2 } }, campos)).toEqual([]); });
  test("dimensão realmente diferente e unidade incorreta são diferenças separadas", () => { expect(comparar({ altura_cm: 21.2 }, { dimensoes: { altura: 20, unidadeMedida: 2 } }, campos).map((i) => i.campo)).toEqual(["altura", "unidadeMedida"]); });
  test("filtro autorizado mantém itensPorCaixa e cest fora do envio", () => {
    const skus = ["TALGARGRDPRT.LA/01878", "TALGARGRDVEM.LA/01886", "TALGARGRDVER.LA/01883"];
    const itens = [...skus, "OUTRO"].flatMap((sku) => ["unidadeMedida", "itensPorCaixa", "cest"].map((campo) => ({ sku, campo })));
    expect(itens.filter((i) => dentroDoFiltro(i, { skus, campos: ["unidadeMedida"] }))).toEqual(skus.map((sku) => ({ sku, campo: "unidadeMedida" })));
  });
  test("sem filtros preserva todos; filtros vazios nunca enviam", () => {
    const i = { sku: "A", campo: "cest" };
    expect(dentroDoFiltro(i, {})).toBe(true);
    expect(dentroDoFiltro(i, { skus: [] })).toBe(false);
    expect(dentroDoFiltro(i, { campos: [] })).toBe(false);
  });
  test("dimensões incompletas recusam PATCH em vez de zerar medidas", () => { expect(() => montarPatch([{ campo: "unidadeMedida", destino: "dimensoes.unidadeMedida", valor_sncf: 1, valor_bling: 2 }], { altura_cm: 21.2 })).toThrow("Dimensão SNCF inválida"); });
  test("confirma ID resolvido e código externo sem vínculo legado", () => {
    expect(() => confirmarCodigo({ id: 16668802225, codigo: "01886" }, ["01886"], "16668802225")).not.toThrow();
    expect(() => confirmarCodigo({ id: 16668802225, codigo: "OUTRO" }, ["01886"], "16668802225")).toThrow("Vínculo Bling mudou");
    expect(() => confirmarCodigo({ id: 1, codigo: "01886" }, ["01886"], "16668802225")).toThrow("Vínculo Bling mudou");
  });
});describe("Repositório de Mídia F3 — fotos no Bling", () => {
  const cFotos: Campo[] = [{ campo: "fotos", origem: "fotos", destino: "midia.imagens.externas", tipo: "fotos" }];
  const bling = (links: string[]) => ({ midia: { imagens: { externas: links.map((link) => ({ link })) } } });
  test("lote: Bling zero fotos e SNCF com fotos gera diferença", () => {
    expect(comparar({ fotos: ["nova"] }, bling([]), cFotos, {}, { fotosSoSeBlingVazio: true }).map(d => d.campo)).toEqual(["fotos"]);
    expect(comparar({ fotos: [] }, bling([]), cFotos, {}, { fotosSoSeBlingVazio: true })).toEqual([]);
  });
  test("lote: qualquer foto em externas, internas ou imagensURL impede diferença de fotos", () => {
    for (const origem of ["externas", "internas", "imagensURL"]) {
      for (const links of [[{ link: "antiga" }], [{ link: "antiga" }, { link: "outra" }]]) {
        expect(comparar({ fotos: ["nova1", "nova2", "nova3"] }, { midia: { imagens: { [origem]: links } } }, cFotos, {}, { fotosSoSeBlingVazio: true })).toEqual([]);
      }
    }
  });
  test("prévia/correção individual continuam comparando quantidades distintas com Bling não vazio", () => {
    const fonte = { fotos: ["nova1", "nova2"] };
    const atual = bling(["antiga"]);
    expect(comparar(fonte, atual, cFotos).map(d => d.campo)).toEqual(["fotos"]);
    expect(comparar(fonte, atual, cFotos, {}, { fotosSoSeBlingVazio: false }).map(d => d.campo)).toEqual(["fotos"]);
    expect(comparar(fonte, atual, cFotos, {}, { fotosSoSeBlingVazio: true })).toEqual([]);
    expect(comparar(fonte, atual, cFotos).map(d => d.campo)).toEqual(["fotos"]);
  });
  test("lote: ignorar fotos não suprime diferenças dos demais campos", () => {
    expect(comparar({ fotos: ["nova1", "nova2"], marca: "Fetély" }, bling(["antiga"]), [...cFotos, ...campos.filter(c => c.campo === "marca")], {}, { fotosSoSeBlingVazio: true }).map(d => d.campo)).toEqual(["marca"]);
  });
  test("mesmas fotos na mesma ordem: sem diferença", () => { expect(comparar({ fotos: ["a", "b"] }, bling(["a", "b"]), cFotos)).toEqual([]); });
  test("leitura cai em imagensURL quando externas vem vazio", () => {
    expect(fotosDoBling({ midia: { imagens: { externas: [], imagensURL: [{ link: "u" }] } } })).toEqual(["u"]);
  });
  test("leitura une externas, internas e imagensURL sem duplicar", () => {
    expect(fotosDoBling({ midia: { imagens: { externas: [{ link: "e" }], internas: [{ link: "i" }, { link: "e" }], imagensURL: [{ link: "u" }] } } })).toEqual(["e", "i", "u"]);
  });
  test("mesma quantidade com links diferentes: sem diferença", () => {
    expect(comparar({ fotos: ["a", "b"] }, { midia: { imagens: { internas: [{ link: "cdn1" }, { link: "cdn2" }] } } }, cFotos)).toEqual([]);
  });
  test("quantidade diferente: diferença e patch com imagensURL", () => {
    const fonte = { fotos: ["a", "b"] };
    const d = comparar(fonte, bling(["a"]), cFotos);
    expect(d.map((x) => x.campo)).toEqual(["fotos"]);
    expect(d[0].valor_sncf).toBe("2 fotos · a");
    expect(d[0].valor_bling).toBe("1 foto · a");
    expect(montarPatch(d, fonte)).toEqual({ midia: { imagens: { imagensURL: [{ link: "a" }, { link: "b" }] } } });
  });
  test("SNCF sem foto: nunca diferença nem patch", () => {
    expect(comparar({ fotos: [] }, bling(["x"]), cFotos)).toEqual([]);
    expect(montarPatch([{ campo: "fotos", destino: "midia.imagens.externas", valor_sncf: "x", valor_bling: null }], { fotos: [] })).toEqual({});
  });
  test("Bling ainda processando após duas releituras: sem erro, com aviso", async () => {
    const avisos: string[] = []; const esperas: number[] = []; let leituras = 0;
    const r = await confirmarAposPatch(async () => { leituras++; return { id: 1, midia: { imagens: {} } }; }, { fotos: ["a"] }, cFotos, {}, ["fotos"], avisos, async (ms) => { esperas.push(ms); });
    expect(r.restantes).toEqual([]); expect(leituras).toBe(2); expect(esperas).toEqual([4000, 6000]); expect(avisos.length).toBe(1);
  });
  test("fotos aparecem na segunda releitura: sem aviso", async () => {
    const avisos: string[] = []; let leituras = 0;
    const r = await confirmarAposPatch(async () => ({ id: 1, midia: { imagens: { internas: ++leituras > 1 ? [{ link: "cdn" }] : [] } } }), { fotos: ["a"] }, cFotos, {}, ["fotos"], avisos, async () => {});
    expect(r.restantes).toEqual([]); expect(avisos).toEqual([]);
  });
});

test("confirmarCodigo aceita qualquer candidato e recusa código fora da lista", () => {
  const codigos = ["01588", "VELBASMED.LM.12/01588", "CAD"];
  for (const codigo of codigos) expect(() => confirmarCodigo({ id: 16668802238, codigo }, codigos, "16668802238")).not.toThrow();
  expect(() => confirmarCodigo({ id: 16668802238, codigo: "OUTRO" }, codigos, "16668802238")).toThrow("Vínculo Bling mudou");
  expect(() => confirmarCodigo({ id: 1, codigo: "CAD" }, codigos, "16668802238")).toThrow("Vínculo Bling mudou");
});
