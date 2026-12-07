import { assertThrows } from "jsr:@std/assert@1";
import { checarParte, LIMITE_PONTE_BYTES } from "./checar.ts";
Deno.test("parte de 41,7 MB passa", () => { checarParte(Math.round(41.7 * 1048576)); });
Deno.test("exatamente 50 MB passa", () => { checarParte(LIMITE_PONTE_BYTES); });
Deno.test("acima de 50 MB recusa", () => {
  assertThrows(() => checarParte(LIMITE_PONTE_BYTES + 1, 2), Error, "Parte 2 tem 50,0 MB — acima do limite de 50 MB");
});
