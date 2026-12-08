import { assert, assertEquals, assertMatch, assertNotMatch } from "https://deno.land/std@0.224.0/assert/mod.ts";

const raiz = new URL("../functions/", import.meta.url);
const SQL_CONVERTIDOS: Record<string, string> = {
  "devolucao-gerar-rascunho-nf/index.ts": "fn_devolucao_dados_nf",
  "refaturar-gerar-nf-substituta/gerar.ts": "fn_refaturar_dados_nf_substituta",
};
const HELPER_EM_ARQUIVO_IRMAO: Record<string, string> = {
  "devolucao-compra-gerar-nf/index.ts": "devolucao-compra-gerar-nf/gerar.ts",
  "bling-produto-sync/index.ts": "bling-produto-sync/kits.ts",
};
// Estas rotinas não montam item: devolvem o código lido do card ou trocam o código por ação humana explícita.
const EXCECOES_CONFERIDAS = new Set([
  "atualizar-nomes-bling/index.ts",
  "bling-produto-inativar-jingle/index.ts",
  "bling-produto-trocar-codigo/index.ts",
]);

async function arquivos(dir: URL, prefixo = ""): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for await (const e of Deno.readDir(dir)) {
    const rel = `${prefixo}${e.name}`;
    if (e.isDirectory) {
      for (const [k, v] of await arquivos(new URL(`${e.name}/`, dir), `${rel}/`)) out.set(k, v);
    } else if (e.isFile && e.name.endsWith(".ts") && !e.name.includes(".test.") && !e.name.endsWith("_test.ts")) {
      out.set(rel, await Deno.readTextFile(new URL(e.name, dir)));
    }
  }
  return out;
}

const fontes = await arquivos(raiz);
const montadores = [...fontes].filter(([, texto]) =>
  /\.(?:post|put|patch)\s*\(/.test(texto) &&
  /["'`](?:\/nfe|\/pedidos\/vendas|\/produtos)/.test(texto) &&
  /(?:\bcodigo\s*:|["']codigo["']\s*:)/.test(texto)
);

Deno.test("nenhum envio ao Bling pode cair no SKU interno quando o código externo falta", () => {
  const proibido = /(?:codigo|["']codigo["'])\s*:\s*[^,\n}]*(?:\?\?|\|\|)[^,\n}]*(?:it|i|l|item)\.sku\b/;
  const achados = [...fontes].filter(([, texto]) => proibido.test(texto)).map(([nome]) => nome);
  assertEquals(achados, [], `Fallback para SKU encontrado em: ${achados.join(", ")}`);
});

Deno.test("todo montador de item/produto com escrita no Bling passa pelo helper ou por conversão SQL conferida", () => {
  const esperados = [
    "enviar-pedido-bling/index.ts",
    "enviar-pedido-bling-b2c/index.ts",
    "regularizacao-gerar-rascunho/index.ts",
    "baixa-uso-gerar-rascunho/index.ts",
    "ti-retorno-gerar-nf/gerar.ts",
    "bling-produto-sync/kits.ts",
    "devolucao-compra-gerar-nf/index.ts",
    "criar-produto-bling/index.ts",
    "atualizar-nomes-bling/index.ts",
    "_shared/nf-direta/gerar.ts",
    ...Object.keys(SQL_CONVERTIDOS),
  ];
  for (const nome of esperados) assert(montadores.some(([arquivo]) => arquivo === nome), `Guarda não encontrou o montador esperado: ${nome}`);

  for (const [nome, texto] of montadores) {
    if (SQL_CONVERTIDOS[nome]) {
      const origemSql = nome === "refaturar-gerar-nf-substituta/gerar.ts"
        ? fontes.get("refaturar-gerar-nf-substituta/index.ts") ?? ""
        : texto;
      assertMatch(origemSql, new RegExp(SQL_CONVERTIDOS[nome]), `${nome}: origem SQL mudou`);
      continue;
    }
    if (EXCECOES_CONFERIDAS.has(nome)) continue;
    const textoConferido = HELPER_EM_ARQUIVO_IRMAO[nome]
      ? `${texto}\n${fontes.get(HELPER_EM_ARQUIVO_IRMAO[nome]) ?? ""}`
      : texto;
    assert(
      /codigoItemBling\s*\(|exigirCodigoExterno\s*\(/.test(textoConferido),
      `${nome}: código montado sem exigirCodigoExterno/codigoItemBling`,
    );
  }
});

Deno.test("as NFs que recebem i.sku só são permitidas porque a origem SQL converte para código externo", async () => {
  const conversao = await Deno.readTextFile(new URL("../../drizzle/migrations/0191_codigo_bling_nas_nfs.sql", import.meta.url));
  for (const fn of Object.values(SQL_CONVERTIDOS)) assertMatch(conversao, new RegExp(fn));
  assert(conversao.includes("fn_produto_codigo_externo"));

  const rigor = await Deno.readTextFile(new URL("../../drizzle/migrations/0251_bling_codigo_externo_fail_loud.sql", import.meta.url));
  assertMatch(rigor, /RAISE EXCEPTION/);
  assertNotMatch(rigor, /coalesce\s*\(\s*\(\s*select codigo_externo[\s\S]*?btrim\(p_sku\)\s*\)/i);
});
