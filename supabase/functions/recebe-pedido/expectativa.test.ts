import { expect, test } from "bun:test";
import { lerDataExpectativa } from "./expectativa.ts";

test("campo ausente: retrocompatível, não informado", () => {
  expect(lerDataExpectativa({})).toEqual({ ok: true, informado: false, valor: null });
});
test("null ou vazio: informado como remoção", () => {
  expect(lerDataExpectativa({ data_expectativa_cliente: null })).toEqual({ ok: true, informado: true, valor: null });
  expect(lerDataExpectativa({ data_expectativa_cliente: "" })).toEqual({ ok: true, informado: true, valor: null });
});
test("data válida passa", () => {
  expect(lerDataExpectativa({ data_expectativa_cliente: "2026-12-10" })).toEqual({ ok: true, informado: true, valor: "2026-12-10" });
});
test("formato ou dia inválido dá erro claro", () => {
  expect(lerDataExpectativa({ data_expectativa_cliente: "10/12/2026" }).ok).toBe(false);
  expect(lerDataExpectativa({ data_expectativa_cliente: "2026-02-30" }).ok).toBe(false);
  expect(lerDataExpectativa({ data_expectativa_cliente: 20261210 }).ok).toBe(false);
});
