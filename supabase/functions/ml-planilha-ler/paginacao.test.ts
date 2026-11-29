import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { todos } from "./paginacao.ts";

function cliente(linhas: any[], error: { message: string } | null = null) {
  const chamadas: { tabela: string; col?: string; ordem?: string; faixa?: number[]; filtro?: string }[] = [];
  const sb = {
    from(tabela: string) {
      const chamada: typeof chamadas[number] = { tabela };
      chamadas.push(chamada);
      const q = {
        select(col: string) { chamada.col = col; return q; },
        order(ordem: string) { chamada.ordem = ordem; return q; },
        range(de: number, ate: number) { chamada.faixa = [de, ate]; return q; },
        eq(_col: string, valor: string) { chamada.filtro = valor; return q; },
        then(resolve: (v: unknown) => unknown) {
          const [de, ate] = chamada.faixa ?? [0, 999];
          return Promise.resolve({ data: error ? null : linhas.slice(de, ate + 1), error }).then(resolve);
        },
      };
      return q;
    },
  };
  return { sb, chamadas };
}

for (const tabela of ["ml_anuncio_planilha", "ml_ficha_planilha"]) {
  Deno.test(`${tabela}: select * pagina por mlb, nunca por *`, async () => {
    const linhas = Array.from({ length: 1001 }, (_, i) => ({ mlb: `MLB${i}` }));
    const { sb, chamadas } = cliente(linhas);
    assertEquals(await todos(sb, tabela, "*", "mlb"), linhas);
    assertEquals(chamadas, [
      { tabela, col: "*", ordem: "mlb", faixa: [0, 999] },
      { tabela, col: "*", ordem: "mlb", faixa: [1000, 1999] },
    ]);
  });
}

Deno.test("bling_anuncio: ordem id independente da primeira coluna e filtro em cada página", async () => {
  const linhas = Array.from({ length: 1000 }, (_, id) => ({ id }));
  const { sb, chamadas } = cliente(linhas);
  assertEquals(await todos(sb, "bling_anuncio", "anuncio_loja_id,sku,sumiu_em,id", "id", (q) => q.eq("loja", "ml")), linhas);
  assertEquals(chamadas.map((c) => [c.ordem, c.faixa, c.filtro]), [["id", [0, 999], "ml"], ["id", [1000, 1999], "ml"]]);
});

Deno.test("paginação preserva erro real com nome da tabela", async () => {
  const { sb } = cliente([], { message: "consulta recusada" });
  await assertRejects(() => todos(sb, "ml_anuncio_planilha", "*", "mlb"), Error, "ml_anuncio_planilha: consulta recusada");
});