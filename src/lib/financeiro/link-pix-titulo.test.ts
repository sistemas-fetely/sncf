import { describe, expect, it } from "vitest";
import { linksPixVivosPorTitulo, type LinkPixTitulo } from "./link-pix-titulo";

describe("link PIX vivo do título", () => {
  const link: LinkPixTitulo = { titulo_id: "titulo", url: "https://pagamento.example/pix", meio: "pix_link", status: "aberto", expira_em: "2026-12-01T00:00:00Z" };
  const agora = Date.parse("2026-11-30T19:46:00Z");
  it("inclui o link PIX aberto e não expirado do título", () => expect(linksPixVivosPorTitulo([link], agora).get("titulo")).toBe(link.url));
  it.each([
    { meio: "pix" }, { meio: "cartao_link" }, { status: "pago" }, { status: "cancelado" },
    { expira_em: "2026-11-30T19:46:00Z" }, { expira_em: null }, { url: null },
  ])("não anuncia como pagável um link inválido %j", (mudanca) => expect(linksPixVivosPorTitulo([{ ...link, ...mudanca }], agora).size).toBe(0));
});