import { expect, test } from "bun:test";
import { lerDataExpectativa } from "./expectativa.ts";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code?: string; message: string } | null };
const mappings = [
  ...["sedex_hoje", "sedex10", "sedex12"].map(modo => ({ modo, modal_codigo: "CORREIOS", centro_tipo_exigido: null })),
  { modo: "pac", modal_codigo: "CORREIOS", centro_tipo_exigido: null },
  { modo: "balcao", modal_codigo: "BALCAO", centro_tipo_exigido: "evento" },
  { modo: "frete_fetely", modal_codigo: "FRETE_FETELY", centro_tipo_exigido: null },
  { modo: "sedex", modal_codigo: "CORREIOS", centro_tipo_exigido: null },
  { modo: "retirada", modal_codigo: "RETIRADA", centro_tipo_exigido: null },
  { modo: "transportadora", modal_codigo: "TRANSPORTADORA", centro_tipo_exigido: null },
];
const services = [
  { servico: "SEDEX HOJE", rotulo: "SEDEX Hoje", modo: "sedex_hoje", codigo_servico: "03204", expresso: true, ativo: true, oferece_venda: true, ordem: 1 },
  { servico: "SEDEX 10", rotulo: "SEDEX 10", modo: "sedex10", codigo_servico: "03158", expresso: true, ativo: true, oferece_venda: true, ordem: 2 },
  { servico: "SEDEX 12", rotulo: "SEDEX 12", modo: "sedex12", codigo_servico: "03140", expresso: true, ativo: true, oferece_venda: true, ordem: 3 },
  { servico: "SEDEX", rotulo: "SEDEX", modo: "sedex", codigo_servico: "03220", expresso: false, ativo: true, oferece_venda: true, ordem: 10 },
  { servico: "PAC", rotulo: "PAC", modo: "pac", codigo_servico: "03298", expresso: false, ativo: true, oferece_venda: true, ordem: 20 },
];
const modals = [
  { codigo: "CORREIOS", sem_despacho: false, ativo: true },
  { codigo: "FRETE_FETELY", sem_despacho: false, ativo: true },
  { codigo: "RETIRADA", sem_despacho: true, ativo: true },
  { codigo: "BALCAO", sem_despacho: true, ativo: true },
  { codigo: "TRANSPORTADORA", sem_despacho: false, ativo: true },
];

export async function handlerFor(options: {
  tables?: Record<string, Row[]>;
  tableError?: string;
  rpc?: (name: string, args: Row) => Promise<Result>;
  internal?: (url: string, init: RequestInit) => Promise<Response>;
} = {}) {
  const tables = { correios_servico_codigo: services, vd_modo_centro_tipo: [
    { modo: "balcao", centro_tipo: "evento" },
    { modo: "balcao", centro_tipo: "showroom" },
  ], ...(options.tables ?? {
    vd_modo_modal: mappings,
    b2c_modal_entrega: modals,
    centro_distribuicao: [
      { codigo: "SITE-SP", tipo: "armazem", cep: "01139000" },
      { codigo: "FET-SP-SR", tipo: "showroom", cep: "01139000" },
      { codigo: "EVENTO-SP", tipo: "evento", cep: "01139000" },
      { codigo: "XPM-SC", tipo: "armazem", poder_de_terceiro: true, cep: "89200000" },
    ],
  }) };
  const calls: { name: string; args: Row }[] = [];
  const quotes: Row[] = [];
  const sb = {
    from(name: string) {
      if (!(name in tables)) throw new Error(`Unexpected table ${name}`);
      let rows = tables[name];
      const result = (): Result => ({ data: rows, error: options.tableError === name ? { message: "Leitura recusada" } : null });
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query; },
        in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[key])); return query; },
        order: (key: string) => { rows = [...rows].sort((a, b) => Number(a[key]) - Number(b[key])); return query; },
        single: async () => ({ ...result(), data: rows[0] ?? null }),
        maybeSingle: async () => ({ ...result(), data: rows[0] ?? null }),
        then: (resolve: (value: Result) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return query;
    },
    async rpc(name: string, args: Row): Promise<Result> {
      if (name === "get_vault_secret") return { data: "test-only", error: null };
      calls.push({ name, args });
      if (options.rpc) return options.rpc(name, args);
      return { data: { valor_itens: 15, frete_cobrado: 0, valor_total: 15 }, error: null };
    },
  };
  let handler: (req: Request) => Promise<Response> = async () => new Response(null, { status: 503 });
  const source = await Bun.file(new URL("./index.ts", import.meta.url)).text();
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(source.replace(/^import .*;\r?\n/gm, ""));
  new Function("createClient", "Deno", "fetch", "lerDataExpectativa", js)(
    () => sb,
    { env: { get: () => "test-only" }, serve: (fn: typeof handler) => { handler = fn; } },
    async (_url: string, init: RequestInit) => {
      quotes.push(JSON.parse(String(init.body)));
      if (options.internal) return options.internal(_url, init);
      return Response.json({ ok: false, erro: "Cotação simulada: nenhuma gravação" });
    },
    lerDataExpectativa,
  );
  const invoke = (body: Row) => handler(new Request("http://localhost/recebe-pedido", {
    method: "POST", headers: { Authorization: "Bearer test-only", "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  return { invoke, calls, quotes };
}

for (const centro of ["SITE-SP"]) {
  for (const cep of ["01139000", ""]) {
    test(`${centro} ${cep ? "com" : "sem"} CEP preserva os modos atuais e passa o CD`, async () => {
      const { invoke, calls, quotes } = await handlerFor();
      const response = await invoke({ tipo: "balcao_calcular", centro_codigo: centro, endereco: { cep }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] });
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(cep ? ["retirada", "sedex", "pac", "frete_fetely"] : ["retirada"]);
      expect(calls.filter(c => c.name === "fn_vd_calcular").every(c => (c.args.p_entrega as Row).centro_codigo === centro)).toBe(true);
      expect(quotes.length).toBe(cep ? 1 : 0);
    });
  }
}

test("modalidades calculam em paralelo sem mudar a ordem das opções", async () => {
  let ativas = 0;
  let maximo = 0;
  const { invoke } = await handlerFor({ rpc: async () => {
    ativas += 1;
    maximo = Math.max(maximo, ativas);
    await new Promise(resolve => setTimeout(resolve, 5));
    ativas -= 1;
    return { data: { valor_itens: 15, frete_cobrado: 0, valor_total: 15 }, error: null };
  } });
  const data = await (await invoke({ tipo: "balcao_calcular", endereco: { cep: "01139000" }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] })).json();
  expect(maximo).toBeGreaterThan(1);
  expect(data.opcoes.map((o: Row) => o.modo)).toEqual(["retirada", "sedex", "pac", "frete_fetely"]);
});

test("EVENTO-SP oferece só balcao com ou sem CEP e nunca cota Correios", async () => {
  for (const cep of ["01139000", ""]) {
    const { invoke, calls, quotes } = await handlerFor();
    const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "EVENTO-SP", endereco: { cep }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] })).json();
    expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(["balcao"]);
    expect(calls).toHaveLength(1);
    expect((calls[0].args.p_entrega as Row).centro_codigo).toBe("EVENTO-SP");
    expect(quotes).toHaveLength(0);
  }
});

test("FET-SP-SR (showroom) oferece só balcao via vd_modo_centro_tipo", async () => {
  for (const cep of ["01139000", ""]) {
    const { invoke, calls, quotes } = await handlerFor();
    const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "FET-SP-SR", endereco: { cep }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] })).json();
    expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(["balcao"]);
    expect((calls[0].args.p_entrega as Row).centro_codigo).toBe("FET-SP-SR");
    expect(quotes).toHaveLength(0);
  }
});

test("CEP inválido não libera modos com despacho; CD omitido usa SITE-SP", async () => {
  const { invoke, calls, quotes } = await handlerFor();
  const data = await (await invoke({ tipo: "balcao_calcular", endereco: { cep: "1234567" }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] })).json();
  expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(["retirada"]);
  expect((calls[0].args.p_entrega as Row).centro_codigo).toBe("SITE-SP");
  expect(quotes).toHaveLength(0);
});

test("modal inativo não entra; modos novos seguem a ordem legada e depois alfabética", async () => {
  const { invoke } = await handlerFor({ tables: {
    vd_modo_modal: [...mappings, ...["zeta", "alfa", "inativo"].map(modo => ({ modo, modal_codigo: modo, centro_tipo_exigido: null }))],
    b2c_modal_entrega: [...modals, ...["zeta", "alfa", "inativo"].map(codigo => ({ codigo, sem_despacho: true, ativo: codigo !== "inativo" }))],
    centro_distribuicao: [{ codigo: "SITE-SP", tipo: "armazem", cep: "01139000" }],
  } });
  const data = await (await invoke({ tipo: "balcao_calcular", endereco: { cep: "01139-000" }, itens: [{ sku: "CL-EH-SAC-15-HAL", quantidade: 1 }] })).json();
  expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(["retirada", "sedex", "pac", "frete_fetely", "alfa", "zeta"]);
});

test("erro de leitura é devolvido sem calcular", async () => {
  const { invoke, calls } = await handlerFor({ tableError: "vd_modo_modal" });
  const response = await invoke({ tipo: "balcao_calcular" });
  expect(response.status).toBe(500);
  expect((await response.json()).error).toBe("Leitura recusada");
  expect(calls).toHaveLength(0);
});

test("declaração valida ambos os UUIDs e apara NSU ou passa null", async () => {
  const { invoke, calls } = await handlerFor();
  const ids = { fop_profile_id: "11111111-1111-4111-8111-111111111111", pedido_id: "22222222-2222-4222-8222-222222222222" };
  for (const field of ["fop_profile_id", "pedido_id"]) {
    expect((await invoke({ tipo: "balcao_declarar_pagamento", ...ids, [field]: "inválido" })).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
  for (const nsu of ["  123  ", "  ", null]) {
    expect((await invoke({ tipo: "balcao_declarar_pagamento", ...ids, nsu })).status).toBe(200);
  }
  expect(calls.map(c => c.args.p_nsu)).toEqual(["123", null, null]);
  expect(calls.every(c => c.name === "fn_balcao_declarar_pagamento" && c.args.p_pedido_id === ids.pedido_id && c.args.p_fop_profile_id === ids.fop_profile_id)).toBe(true);
});

test("declaração preserva retorno e erro real da RPC", async () => {
  for (const error of [null, { code: "P0001", message: "Pagamento não permitido" }]) {
    const { invoke } = await handlerFor({ rpc: async () => ({ data: { declarado: true }, error }) });
    const response = await invoke({ tipo: "balcao_declarar_pagamento", fop_profile_id: "11111111-1111-4111-8111-111111111111", pedido_id: "22222222-2222-4222-8222-222222222222" });
    expect(response.status).toBe(error ? 400 : 200);
    expect(await response.json()).toEqual(error ? { ok: false, error: error.message } : { ok: true, declarado: true });
  }
});

const ids = { fop_profile_id: "11111111-1111-4111-8111-111111111111", pedido_id: "22222222-2222-4222-8222-222222222222" };
const safraResponse = { ok: true, url: "https://example.test/pix", expira_em: "2026-11-14T17:00:00Z", pagamento_link_id: "link-test" };
const internal = async (url: string, init: RequestInit) => {
  expect(url.endsWith("/functions/v1/safrapay-link")).toBe(true);
  expect((init.headers as Record<string, string>)["x-chamador"]).toBe("recebe-pedido-balcao");
  return Response.json(safraResponse);
};

test("criação pix_safra devolve URL, validade, meio pix e id do link", async () => {
  const { invoke, calls, quotes } = await handlerFor({ internal, rpc: async () => ({ data: { pedido_id: ids.pedido_id, pagamento: "pix_safra" }, error: null }) });
  const data = await (await invoke({ tipo: "balcao_criar", ...ids, pagamento: "pix_safra" })).json();
  expect(calls[0].args.p_pagamento).toBe("pix_safra");
  expect(data).toMatchObject({ url: safraResponse.url, link_pagamento: safraResponse.url, expira_em: safraResponse.expira_em, meio: "pix", pagamento_link_id: "link-test" });
  expect(quotes[0]).toEqual({ pedido_id: ids.pedido_id, forcar_novo: false });
});

test("criação PIX local não chama Safra; cartão continua chamando", async () => {
  for (const pagamento of ["pix", "cartao"]) {
    const { invoke, quotes } = await handlerFor({ internal, rpc: async () => ({ data: { pedido_id: ids.pedido_id, pagamento, link_pagamento: "qr-local" }, error: null }) });
    const data = await (await invoke({ tipo: "balcao_criar", ...ids, pagamento })).json();
    expect(quotes.length).toBe(pagamento === "pix" ? 0 : 1);
    expect(data.link_pagamento).toBe(pagamento === "pix" ? "qr-local" : safraResponse.url);
  }
});

test("balcao_link usa a regra e não a forma pix para distinguir QR e Safra", async () => {
  for (const codigo of ["pix", "pix_safra"]) {
    const { invoke, quotes } = await handlerFor({ internal, tables: {
      vendedores: [{ id: "vend", fop_profile_id: ids.fop_profile_id }],
      pedidos: [{ id: ids.pedido_id, origem: "venda_direta", vendedor_id: "vend", forma_solicitada: "pix", regra_pagamento_id: "regra" }],
      regras_pagamento_pedido: [{ id: "regra", codigo }],
      vw_venda_direta_gestao: [{ id: ids.pedido_id, link_pagamento: "qr-local" }],
    } });
    const data = await (await invoke({ tipo: "balcao_link", ...ids })).json();
    expect(data.meio).toBe("pix");
    expect(data.url).toBe(codigo === "pix" ? "qr-local" : safraResponse.url);
    expect(quotes.length).toBe(codigo === "pix" ? 0 : 1);
  }
});

test("edição e troca geram novo PIX Safra por regra ou sinal da RPC", async () => {
  for (const tipo of ["balcao_editar", "balcao_trocar_meio"]) {
    for (const res of [{ pagamento: "pix_safra", meio_trocado: true }, { precisa_novo_link_pix: true }]) {
      const { invoke, quotes } = await handlerFor({ internal, rpc: async () => ({ data: res, error: null }) });
      const data = await (await invoke({ tipo, ...ids, meio: "pix_safra" })).json();
      expect(data).toMatchObject({ url: safraResponse.url, expira_em: safraResponse.expira_em, meio: "pix", pagamento_link_id: "link-test" });
      expect(quotes[0]).toEqual({ pedido_id: ids.pedido_id, forcar_novo: true });
    }
  }
});

test("erro Safra após criação fica explícito sem desfazer pedido", async () => {
  const { invoke } = await handlerFor({ internal: async () => Response.json({ erro: "PIX por link desligado" }, { status: 409 }), rpc: async () => ({ data: { pedido_id: ids.pedido_id, pagamento: "pix_safra" }, error: null }) });
  const data = await (await invoke({ tipo: "balcao_criar", ...ids, pagamento: "pix_safra" })).json();
  expect(data.pedido_id).toBe(ids.pedido_id);
  expect(data.link_erro).toBe("PIX por link desligado");
  expect(data.url).toBeNull();
});

test("declaração pix_safra propaga a recusa da regra persistida sem chamar Safra", async () => {
  const message = "PIX pelo Safra confirma sozinho pelo link — nao precisa declarar.";
  const { invoke, quotes } = await handlerFor({ rpc: async () => ({ data: null, error: { code: "22023", message } }) });
  const response = await invoke({ tipo: "balcao_declarar_pagamento", ...ids, meio: "pix" });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ ok: false, error: message });
  expect(quotes).toHaveLength(0);
});

test("armazém de terceiro só oferece transportadora com CEP válido e nunca Correios", async () => {
  for (const cep of ["01310100", "1234567", ""]) {
    const { invoke, calls, quotes } = await handlerFor();
    const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "XPM-SC", endereco: { cep } })).json();
    expect(data.opcoes.map((o: { modo: string }) => o.modo)).toEqual(cep.length === 8 ? ["transportadora"] : []);
    expect(calls.length).toBe(cep.length === 8 ? 1 : 0);
    expect(quotes).toHaveLength(0);
  }
});

test("cálculo passa transportadora escolhida ou null e devolve identificação do frete", async () => {
  for (const transportadora of ["transportadora-teste", undefined]) {
    const { invoke, calls } = await handlerFor({ rpc: async () => ({ data: {
      endereco_entrega: { frete: { transportadora_id: "recomendada", transportadora_nome: "Nome do banco", prazo_dias: 3 } },
      frete_cobrado: 33.31, valor_total: 48.31,
    }, error: null }) });
    const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "XPM-SC", endereco: { cep: "01310100" }, transportadora_id: transportadora })).json();
    expect((calls[0].args.p_entrega as Row).transportadora_id).toBe(transportadora ?? null);
    expect(data.opcoes[0]).toMatchObject({ modo: "transportadora", transportadora_id: "recomendada", transportadora_nome: "Nome do banco", frete_cobrado: 33.31, valor_total: 48.31 });
  }
});

test("cotação transportadora preserva retorno e argumentos da RPC", async () => {
  const retorno = { ok: true, opcoes: [{ nome: "Ícaro", valor: 33.31 }], recomendada: { nome: "Ícaro" }, peso_usado: 1.5 };
  const { invoke, calls, quotes } = await handlerFor({ rpc: async () => ({ data: retorno, error: null }) });
  const itens = [{ sku: "produto", quantidade: 2 }];
  expect(await (await invoke({ tipo: "balcao_cotar_transportadora", cep: "01310100", endereco: { cep: "outro" }, itens, valor: 100 })).json()).toEqual(retorno);
  expect(calls[0]).toEqual({ name: "fn_vd_cotar_transportadora", args: { p_cep: "01310100", p_itens: itens, p_valor: 100 } });
  await invoke({ tipo: "balcao_cotar_transportadora", endereco: { cep: "89200000" }, itens: {} });
  expect(calls[1].args).toEqual({ p_cep: "89200000", p_itens: [], p_valor: null });
  await invoke({ tipo: "balcao_cotar_transportadora" });
  expect(calls[2].args.p_cep).toBe("");
  expect(quotes).toHaveLength(0);
});

test("cotação preserva ok=false e erro literal da RPC", async () => {
  for (const error of [null, { code: "P0001", message: "CEP não atendido" }]) {
    const { invoke } = await handlerFor({ rpc: async () => ({ data: { ok: false, erro: "Sem opções" }, error }) });
    const response = await invoke({ tipo: "balcao_cotar_transportadora" });
    expect(response.status).toBe(error ? 400 : 200);
    expect(await response.json()).toEqual(error ? { ok: false, error: "CEP não atendido" } : { ok: false, erro: "Sem opções" });
  }
});

test("Balcão SP oferece expressos cotados na ordem da dimensão e devolve data prevista", async () => {
  const cotacoes = services.map(s => ({ codigo: s.codigo_servico, preco: 30, data_prevista: "2026-12-02", erro: null }));
  const { invoke, calls, quotes } = await handlerFor({
    internal: async () => Response.json({ ok: true, cotacao_id: "cotacao", cotacoes }),
    rpc: async () => ({ data: { frete_cobrado: 38, valor_total: 53, endereco_entrega: { frete: { gratis: false } } }, error: null }),
  });
  const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "SITE-SP", endereco: { cep: "01310100" } })).json();
  expect(data.opcoes.map((o: Row) => o.modo)).toEqual(["retirada", "sedex_hoje", "sedex10", "sedex12", "sedex", "pac", "frete_fetely"]);
  expect(data.opcoes.filter((o: Row) => services.some(s => s.modo === o.modo)).every((o: Row) => o.data_prevista === "2026-12-02")).toBe(true);
  expect(data.opcoes.filter((o: Row) => ["sedex_hoje", "sedex10", "sedex12"].includes(String(o.modo))).map((o: Row) => [o.frete_cobrado, o.gratis])).toEqual([[38, false], [38, false], [38, false]]);
  expect(quotes[0].servicos).toEqual(["03204", "03158", "03140", "03220", "03298"]);
  expect(calls.filter(c => c.name === "fn_vd_calcular")).toHaveLength(7);
});

test("balcao_calcular não devolve sedex_hoje quando oferece_venda=false nem pede sua cotação", async () => {
  const cotacoes = services.map(s => ({ codigo: s.codigo_servico, preco: 30, data_prevista: "2026-12-02", erro: null }));
  const semHoje = services.map(s => s.modo === "sedex_hoje" ? { ...s, oferece_venda: false } : s);
  const { invoke, quotes } = await handlerFor({
    tables: { correios_servico_codigo: semHoje, vd_modo_modal: mappings, b2c_modal_entrega: modals, centro_distribuicao: [{ codigo: "SITE-SP", tipo: "armazem", cep: "01139000" }] },
    internal: async () => Response.json({ ok: true, cotacao_id: "cotacao", cotacoes }),
    rpc: async () => ({ data: { frete_cobrado: 38, valor_total: 53, endereco_entrega: { frete: { gratis: false } } }, error: null }),
  });
  const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "SITE-SP", endereco: { cep: "01310100" } })).json();
  expect(data.opcoes.map((o: Row) => o.modo)).toEqual(["retirada", "sedex10", "sedex12", "sedex", "pac", "frete_fetely"]);
  expect(quotes[0].servicos).toEqual(["03158", "03140", "03220", "03298"]);
});

for (const modo of ["sedex_hoje", "sedex10", "sedex12"]) {
  test(`${modo} sem preço ou com erro não aparece e não recebe fallback`, async () => {
    for (const cotacao of [{ preco: null }, { preco: 30, erro: "PRZ-008" }]) {
      const { invoke, calls } = await handlerFor({ internal: async () => Response.json({ ok: true, cotacao_id: "cotacao", cotacoes: [{ modo, ...cotacao }] }) });
      const data = await (await invoke({ tipo: "balcao_calcular", endereco: { cep: "01310100" } })).json();
      expect(data.opcoes.some((o: Row) => o.modo === modo)).toBe(false);
      expect(calls.some(c => c.name === "fn_vd_calcular" && (c.args.p_entrega as Row).modo === modo)).toBe(false);
    }
  });
  test(`${modo} nunca é oferecido grátis`, async () => {
    const { invoke } = await handlerFor({
      internal: async () => Response.json({ ok: true, cotacao_id: "cotacao", cotacoes: [{ modo, preco: 30 }] }),
      rpc: async () => ({ data: { frete_cobrado: 0, endereco_entrega: { frete: { gratis: true } } }, error: null }),
    });
    const data = await (await invoke({ tipo: "balcao_calcular", endereco: { cep: "01310100" } })).json();
    expect(data.opcoes.find((o: Row) => o.modo === modo)).toMatchObject({ ok: false, erro: "Serviço expresso exige frete cobrado, nunca grátis." });
  });
}

test("origem SC própria mantém só Correios comuns mesmo com preço expresso", async () => {
  const { invoke, quotes } = await handlerFor({ tables: {
    vd_modo_modal: mappings, b2c_modal_entrega: modals,
    centro_distribuicao: [{ codigo: "SITE-SP", cep: "01139000", tipo: "armazem" }, { codigo: "SC", cep: "89200000", tipo: "armazem" }],
  }, internal: async () => Response.json({ ok: true, cotacao_id: "cotacao", cotacoes: services.map(s => ({ modo: s.modo, preco: 30 })) }) });
  const data = await (await invoke({ tipo: "balcao_calcular", centro_codigo: "SC", endereco: { cep: "01310100" } })).json();
  expect(data.opcoes.map((o: Row) => o.modo)).toEqual(["retirada", "sedex", "pac", "frete_fetely"]);
  expect(quotes[0].servicos).toEqual(["03220", "03298"]);
});

test("falha na dimensão Correios retorna a mensagem real e não calcula", async () => {
  const { invoke, calls, quotes } = await handlerFor({ tableError: "correios_servico_codigo" });
  const response = await invoke({ tipo: "balcao_calcular" });
  expect(response.status).toBe(500);
  expect((await response.json()).error).toBe("Leitura recusada");
  expect(calls).toHaveLength(0); expect(quotes).toHaveLength(0);
});
const idsCancelar = { fop_profile_id: "11111111-1111-4111-8111-111111111111", pedido_id: "22222222-2222-4222-8222-222222222222" };

test("balcao_cancelar chama a RPC e dispara o sync só do pedido", async () => {
  const urls: string[] = [];
  const heads: Headers[] = [];
  const { invoke, calls, quotes } = await handlerFor({
    rpc: async () => ({ data: { cancelado: true }, error: null }),
    internal: async (url, init) => { urls.push(url); heads.push(new Headers(init.headers)); return Response.json({ ok: true }); },
  });
  const r = await invoke({ tipo: "balcao_cancelar", ...idsCancelar, motivo: "cliente desistiu" });
  expect(r.status).toBe(200);
  const data = await r.json();
  expect(data).toEqual({ ok: true, cancelado: true });
  expect(calls).toEqual([{ name: "fn_balcao_vd_cancelar", args: { p_fop_profile_id: idsCancelar.fop_profile_id, p_pedido_id: idsCancelar.pedido_id, p_motivo: "cliente desistiu" } }]);
  expect(urls[0]).toContain("/functions/v1/safrapay-link-sync");
  expect(heads[0].get("x-cron-secret")).toBe("test-only");
  expect(quotes).toEqual([{ pedido_id: idsCancelar.pedido_id }]);
});

test("balcao_cancelar devolve a mensagem real do banco e não dispara sync", async () => {
  const message = "Pedido já pago — não pode ser cancelado pelo comercial.";
  const { invoke, quotes } = await handlerFor({ rpc: async () => ({ data: null, error: { code: "P0001", message } }) });
  const r = await invoke({ tipo: "balcao_cancelar", ...idsCancelar, motivo: "x" });
  expect(r.status).toBe(400);
  expect(await r.json()).toEqual({ ok: false, error: message });
  expect(quotes).toHaveLength(0);
});

test("balcao_cancelar com falha do sync mantém ok e devolve aviso_link", async () => {
  const { invoke } = await handlerFor({
    rpc: async () => ({ data: { cancelado: true }, error: null }),
    internal: async () => Response.json({ ok: false, erro: "Safra fora do ar" }, { status: 502 }),
  });
  const data = await (await invoke({ tipo: "balcao_cancelar", ...idsCancelar, motivo: "x" })).json();
  expect(data).toMatchObject({ ok: true, cancelado: true, aviso_link: "Safra fora do ar" });
});

test("balcao_cancelar com sync lançando erro de rede ainda devolve ok", async () => {
  const { invoke } = await handlerFor({
    rpc: async () => ({ data: { cancelado: true }, error: null }),
    internal: async () => { throw new Error("conexão recusada"); },
  });
  const data = await (await invoke({ tipo: "balcao_cancelar", ...idsCancelar, motivo: "x" })).json();
  expect(data).toMatchObject({ ok: true, aviso_link: "conexão recusada" });
});

test("FOP manda nsu na maquininha e grava no pedido (criação e edição); sem nsu não chama", async () => {
  const rpc = async (name: string) => name === "fn_vd_gravar_nsu_maquininha"
    ? { data: { ok: true, nsu: "17863329806", situacao: "confirmavel", confirmado: true }, error: null }
    : { data: { pedido_id: ids.pedido_id, pagamento: "cartao_maquininha" }, error: null };
  const c = await handlerFor({ rpc });
  const data = await (await c.invoke({ tipo: "balcao_criar", ...ids, pagamento: "cartao_maquininha", entrega: { modo: "balcao", nsu: " 17863329806 " } })).json();
  const g = c.calls.find(x => x.name === "fn_vd_gravar_nsu_maquininha");
  expect(g?.args).toEqual({ p_pedido_id: ids.pedido_id, p_nsu: "17863329806", p_origem: "fop" });
  expect(data).toMatchObject({ nsu_maquininha: "17863329806", pagamento_safrapay: { confirmado: true } });
  const e = await handlerFor({ rpc });
  await e.invoke({ tipo: "balcao_editar", ...ids, entrega: { modo: "balcao", nsu: "17863329806" } });
  expect(e.calls.some(x => x.name === "fn_vd_gravar_nsu_maquininha" && x.args.p_pedido_id === ids.pedido_id)).toBe(true);
  const s = await handlerFor({ rpc });
  await s.invoke({ tipo: "balcao_criar", ...ids, pagamento: "cartao_maquininha", entrega: { modo: "balcao" } });
  expect(s.calls.some(x => x.name === "fn_vd_gravar_nsu_maquininha")).toBe(false);
  const p = await handlerFor({ rpc: async (name: string) => name === "fn_vd_gravar_nsu_maquininha" ? { data: null, error: null } : { data: { pedido_id: ids.pedido_id, pagamento: "pix" }, error: null } });
  await p.invoke({ tipo: "balcao_criar", ...ids, pagamento: "pix", entrega: { nsu: "123" } });
  expect(p.calls.some(x => x.name === "fn_vd_gravar_nsu_maquininha")).toBe(false);
});
