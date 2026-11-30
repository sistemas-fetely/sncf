import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { eanItemNfe } from "./ean.ts";

Deno.test("cEAN preserva zeros e tem prioridade sobre cEANTrib", () => {
  assertEquals(eanItemNfe("<prod><cEAN>0631911283871</cEAN><cEANTrib>7891234567890</cEANTrib></prod>"), "0631911283871");
});
Deno.test("SEM GTIN usa cEANTrib", () => {
  assertEquals(eanItemNfe("<cEAN>SEM GTIN</cEAN><cEANTrib>07891234567890</cEANTrib>"), "07891234567890");
});
Deno.test("ausência de cEAN usa cEANTrib", () => {
  assertEquals(eanItemNfe("<cEANTrib>12345678</cEANTrib>"), "12345678");
});
Deno.test("sem ambos os GTINs retorna null", () => {
  assertEquals(eanItemNfe("<cEAN>SEM GTIN</cEAN><cEANTrib>SEM GTIN</cEANTrib>"), null);
  assertEquals(eanItemNfe("<cEAN></cEAN>"), null);
  assertEquals(eanItemNfe("<prod><cProd>A</cProd></prod>"), null);
});