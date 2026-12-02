import { expect, test } from "bun:test";
import { comparar, decidirEnvioFotos, filtroAplicacao, dentroDoFiltro, type Campo } from "./regras.ts";
import { portaCronPermite } from "./porta.ts";
import { assinaturaFotos } from "../_shared/bling/fotos-produto.ts";
const cFotos: Campo[] = [{ campo: "fotos", origem: "fotos", destino: "midia.imagens.externas", tipo: "fotos" }];
const bling = (n: number) => ({ midia: { imagens: { externas: Array.from({ length: n }, (_, i) => ({ link: `b${i}` })) } } });
test("assinatura estável e sensível à ordem", async () => {
  const a = await assinaturaFotos(["u1", "u2"]);
  expect(a).toBe(await assinaturaFotos(["u1", "u2"]));
  expect(a).toMatch(/^[0-9a-f]{64}$/);
  expect(a).not.toBe(await assinaturaFotos(["u2", "u1"]));
  expect(await assinaturaFotos(["x"])).toBe("2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
});
test("lote: dono com assinatura diferente → diferença; igual → sem; não-dono com foto → sem", async () => {
  const fonte = { fotos: ["n1", "n2"] }, atual = await assinaturaFotos(fonte.fotos);
  const op = (dono: string | null) => ({ fotosSoSeBlingVazio: true, assinaturaFotosDono: dono, assinaturaFotosAtual: atual });
  expect(comparar(fonte, bling(2), cFotos, {}, op("velha")).map((d) => d.campo)).toEqual(["fotos"]);
  expect(comparar(fonte, bling(2), cFotos, {}, op(atual))).toEqual([]);
  expect(comparar(fonte, bling(3), cFotos, {}, op(null))).toEqual([]);
  expect(comparar(fonte, bling(0), cFotos, {}, op(null)).map((d) => d.campo)).toEqual(["fotos"]);
  expect(comparar({ fotos: [] }, bling(2), cFotos, {}, op("velha"))).toEqual([]);
});
test("massa: dono com foto no Bling envia; não-dono ignora", () => {
  for (const acao of ["aplicar", "automatico", "fotos_auto"]) {
    expect(decidirEnvioFotos(acao, bling(2), true).status).toBe("enviar");
    expect(decidirEnvioFotos(acao, bling(2), false).status).toBe("ignorado");
    expect(decidirEnvioFotos(acao, bling(0), false).status).toBe("enviar");
  }
});
test("fotos_auto só pega itens fotos; outros campos ficam intocados", () => {
  const f = filtroAplicacao("fotos_auto", { campos: ["marca", "gtin"] });
  expect(f.campos).toEqual(["fotos"]);
  expect(dentroDoFiltro({ sku: "A", campo: "fotos" }, f)).toBe(true);
  for (const campo of ["marca", "gtin", "pesoBruto"]) expect(dentroDoFiltro({ sku: "A", campo }, f)).toBe(false);
  expect(filtroAplicacao("aplicar", { campos: ["marca"] }).campos).toEqual(["marca"]);
});
test("porta x-cron-secret aceita fotos_auto", () => {
  expect(portaCronPermite({ acao: "fotos_auto" })).toBe(true);
});
