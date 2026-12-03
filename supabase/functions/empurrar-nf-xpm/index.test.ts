import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { decidirDestinoNf, ERRO_CODIGO_EXPEDICAO_DIVERGENTE } from "./destino.ts";

// Executa a defesa real imediatamente anterior à montagem e ao POST, sem rede nem banco.
const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
const inicio = source.indexOf("    for (const item of itens) {");
const fim = source.indexOf("      const { data: montado", inicio);
const defesa = source.slice(inicio, fim)
  .replace('        motivo: string,\n        status: "erro" | "aguardando_xpm",\n', "        motivo,\n        status,\n");
const executarDefesa = new Function(
  "sb",
  "itens",
  "decidirDestinoNf",
  "ERRO_CODIGO_EXPEDICAO_DIVERGENTE",
  `return (async () => { let bloqueados = 0; ${defesa}\n } return { bloqueados }; })()`,
);

type Cenario = { codigoPedido: string | null; aguardandoSubstituicao: boolean };

function client(cenario: Cenario, updates: Record<string, unknown>[], rpcs: string[]) {
  return {
    from(table: string) {
      if (table === "pedidos") {
        const q = {
          select() { return q; },
          eq() { return q; },
          maybeSingle() {
            return Promise.resolve({ data: { xpm_expedicao_codigo: cenario.codigoPedido }, error: null });
          },
        };
        return q;
      }
      if (table === "xpm_nf_fila") {
        return {
          update(values: Record<string, unknown>) {
            updates.push(values);
            return { eq: () => Promise.resolve({ error: null }) };
          },
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
    rpc(nome: string) {
      rpcs.push(nome);
      return Promise.resolve({ data: cenario.aguardandoSubstituicao, error: null });
    },
  };
}

async function executar(codigoFila: string, cenario: Cenario) {
  const updates: Record<string, unknown>[] = [];
  const rpcs: string[] = [];
  const sb = client(cenario, updates, rpcs);
  const resultado = await executarDefesa(
    sb,
    [{ id: "fila-1", nf_id: "nf-1", pedido_id: "pedido-1", expedicao_codigo: codigoFila, tentativas: 0 }],
    decidirDestinoNf,
    ERRO_CODIGO_EXPEDICAO_DIVERGENTE,
  );
  return { ...resultado, updates, rpcs };
}

Deno.test("defesa real: NF antes da substituição não alcança o POST no código antigo", async () => {
  const r = await executar("SHP-1423", { codigoPedido: "SHP-1423", aguardandoSubstituicao: true });
  assertEquals(r.bloqueados, 1);
  assertEquals(r.updates[0].status, "aguardando_xpm");
  assertEquals(String(r.updates[0].ultimo_erro).startsWith(ERRO_CODIGO_EXPEDICAO_DIVERGENTE), true);
  assertEquals(r.rpcs, ["fn_nf_reenvio_aguarda_substituicao"]);
});

Deno.test("defesa real: fila antiga é reapontada depois do aceite da nova expedição", async () => {
  const r = await executar("SHP-1423", { codigoPedido: "SHP-1423-R2", aguardandoSubstituicao: false });
  assertEquals(r.bloqueados, 1);
  assertEquals(r.updates[0].expedicao_codigo, "SHP-1423-R2");
  assertEquals(r.updates[0].status, "erro");
});

Deno.test("defesa real: NF depois da substituição segue somente com o código novo", async () => {
  const r = await executar("SHP-1423-R2", { codigoPedido: "SHP-1423-R2", aguardandoSubstituicao: false });
  assertEquals(r.bloqueados, 0);
  assertEquals(r.updates.length, 0);
});
