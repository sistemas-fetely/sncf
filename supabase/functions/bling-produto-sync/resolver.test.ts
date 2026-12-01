import { expect, test } from "bun:test";
import { resolverProduto, codigosBling } from "./resolver.ts";
test("canônico primeiro: 1 GET quando o canônico confere", async () => {
  const chamadas: string[] = [];
  const r = await resolverProduto(["VNOUM.GL.7.4"], 16661151871, "16641076798", async (p) => { chamadas.push(p); return { data: { id: 16641076798, codigo: "VNOUM.GL.7.4" } }; });
  expect(chamadas).toEqual(["/produtos/16641076798"]); expect(r.bling_id).toBe("16641076798"); expect(r.resolucao.fonte).toBe("canonico"); expect(r.resolucao.id_desatualizado).toBe(false);
});
test("canônico de outro card cai para o cache e marca id desatualizado", async () => {
  const chamadas: string[] = [];
  const r = await resolverProduto(["ABC"], 2, "1", async (p) => { chamadas.push(p); return { data: p === "/produtos/1" ? { id: 1, codigo: "XYZ" } : { id: 2, codigo: "ABC" } }; });
  expect(chamadas).toEqual(["/produtos/1", "/produtos/2"]); expect(r.resolucao.fonte).toBe("bling_produtos_cache"); expect(r.resolucao.id_desatualizado).toBe(true);
});
test("404 procura código exato e lê detalhe fresco", async () => {
  const chamadas: string[] = [];
  const r = await resolverProduto(["ABC"], null, "1", async (p) => { chamadas.push(p); if (p === "/produtos/1") throw { status: 404 }; return { data: p.includes("?") ? [{ id: 2, codigo: "ABC" }] : { id: 2, codigo: "ABC" } }; });
  expect(chamadas).toEqual(["/produtos/1", "/produtos?codigos[]=ABC", "/produtos/2"]); expect(r.bling_id).toBe("2");
});
test("ausente é sem vínculo, não erro", async () => { const r = await resolverProduto(["ABC"], null, null, async () => ({ data: [] })); expect(r.bling_id).toBeNull(); expect(r.resolucao.fonte).toBe("sem_vinculo"); });
test("falha 429 não vira sem vínculo", async () => { await expect(resolverProduto(["ABC"], 1, null, async () => { throw new Error("Bling 429"); })).rejects.toThrow("429"); });
test("código parecido não é vínculo", async () => { expect((await resolverProduto(["ABC"], null, null, async () => ({ data: [{ id: 2, codigo: "ABCD" }] }))).bling_id).toBeNull(); });
test("codigo_externo preserva 01588 na busca exata e no detalhe", async () => {
  const codigo = codigosBling({ sku: "VELBASMED.LM.12/01588", codigo_externo: "01588" });
  const chamadas: string[] = [];
  const r = await resolverProduto(codigo, null, null, async (p) => { chamadas.push(p); return { data: p.includes("?") ? [{ id: 16668802238, codigo: "01588" }] : { id: 16668802238, codigo: "01588" } }; });
  expect(chamadas).toEqual(["/produtos?codigos[]=01588", "/produtos/16668802238"]); expect(r.resolucao.codigo_usado).toBe("01588"); expect(r.bling_id).toBe("16668802238");
});
test("codigo_externo vazio ou nulo usa sku", () => { for (const codigo_externo of ["", null, undefined]) expect(codigosBling({ sku: "ABC", codigo_externo })).toEqual(["ABC"]); });
test("detalhe por ID é aceito com código externo, não SKU", async () => { expect((await resolverProduto(["01588"], 16668802238, null, async () => ({ data: { id: 16668802238, codigo: "01588" } }))).resolucao.fonte).toBe("bling_produtos_cache"); });
test("detalhe da busca com código diferente falha explicitamente", async () => { await expect(resolverProduto(["01588"], null, null, async (p) => ({ data: p.includes("?") ? [{ id: 1, codigo: "01588" }] : { id: 1, codigo: "1588" } }))).rejects.toThrow("código diferente de 01588"); });

test("lista preserva ordem, zeros e remove vazios e repetidos", () => {
  expect(codigosBling({ codigo_externo: "01588", sku: "VELBASMED.LM.12/01588", cod_cadastro: "01588" })).toEqual(["01588", "VELBASMED.LM.12/01588"]);
  expect(codigosBling({ codigo_externo: " ", sku: "ABC", cod_cadastro: "01000" })).toEqual(["ABC", "01000"]);
});
test("ID canônico aceita SKU mesmo com código externo diferente", async () => {
  const chamadas: string[] = [];
  const r = await resolverProduto(["01588", "VELBASMED.LM.12/01588", "CAD"], null, 16668802238, async (p) => {
    chamadas.push(p); return { data: { id: 16668802238, codigo: "VELBASMED.LM.12/01588" } };
  });
  expect(chamadas).toEqual(["/produtos/16668802238"]);
  expect(r.resolucao.fonte).toBe("canonico");
  expect(r.resolucao.codigo_usado).toBe("VELBASMED.LM.12/01588");
});
test("busca cai no segundo código e para antes do terceiro", async () => {
  const chamadas: string[] = [];
  const r = await resolverProduto(["01588", "SKU", "CAD"], null, null, async (p) => {
    chamadas.push(p);
    return { data: p === "/produtos?codigos[]=01588" ? [{ id: 9, codigo: "015880" }] : p.includes("?") ? [{ id: 2, codigo: "SKU" }] : { id: 2, codigo: "SKU" } };
  });
  expect(chamadas).toEqual(["/produtos?codigos[]=01588", "/produtos?codigos[]=SKU", "/produtos/2"]);
  expect(r.resolucao.codigo_usado).toBe("SKU");
});
test("duplicidade exata no mesmo código falha sem tentar outro", async () => {
  const chamadas: string[] = [];
  await expect(resolverProduto(["01588", "SKU"], null, null, async (p) => {
    chamadas.push(p); return { data: [{ id: 1, codigo: "01588" }, { id: 2, codigo: "01588" }] };
  })).rejects.toThrow("mais de um produto com código 01588");
  expect(chamadas).toEqual(["/produtos?codigos[]=01588"]);
});
test("terceiro código cod_cadastro também resolve", async () => {
  const r = await resolverProduto(["EXT", "SKU", "01000"], null, null, async (p) => ({
    data: p.includes("?") ? p.endsWith("01000") ? [{ id: 3, codigo: "01000" }] : [] : { id: 3, codigo: "01000" },
  }));
  expect(r.bling_id).toBe("3"); expect(r.resolucao.codigo_usado).toBe("01000");
});
