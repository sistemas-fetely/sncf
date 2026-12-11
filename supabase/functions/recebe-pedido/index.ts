import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { lerDataExpectativa } from "./expectativa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { error: "Método não permitido. Use POST." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse(400, { error: "Corpo JSON malformado" });
    }

    // ── pull-catalogo REMOVIDO em 07/09/2026 ──
    // Fazia upsert direto em sncf_produtos com onConflict "sku", fora da RPC, e o comentário
    // afirmava ser chamado pelo cron sync-catalogo-diario — o que já não era verdade: o cron
    // chama a sincronizar-catalogo do FOP, que empurra para o branch "catalogo" logo abaixo.
    // Trilho único de catálogo é fn_upsert_catalogo. Histórico no git.
    if (body?.tipo === "pull-catalogo") {
      return jsonResponse(410, {
        error: "tipo 'pull-catalogo' desativado em 07/09/2026.",
        use: "{tipo:'catalogo', produtos:[...]}",
      });
    }
    // ── fim ──

    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse(401, { error: "Authorization Bearer ausente ou malformado" });
    }
    const senhaRecebida = authHeader.substring(7).trim();

    const { data: senhaEsperada, error: vaultError } = await supabase
      .rpc("get_vault_secret", { p_name: "FOP_INBOUND_TOKEN" });

    if (vaultError || !senhaEsperada) {
      console.error("[recebe-pedido] Falha ao ler senha do cofre", vaultError);
      return jsonResponse(500, { error: "Erro de configuração interna" });
    }

    if (senhaRecebida !== senhaEsperada) {
      console.warn("[recebe-pedido] Senha inválida");
      return jsonResponse(401, { error: "Senha inválida" });
    }

    // ── Branches: balcao_* — Balcão B2C (venda B2C do comercial pelo FOP) ──
    // Autenticação já validada acima via FOP_INBOUND_TOKEN
    if (typeof body?.tipo === "string" && body.tipo.startsWith("balcao_")) {
      const chamarInterna = async (fn: string, payload: unknown): Promise<{ status: number; json: any }> => {
        const r = await fetch(`${supabaseUrl}/functions/v1/${fn}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey,
            "Content-Type": "application/json", "x-chamador": "recebe-pedido-balcao",
          },
          body: JSON.stringify(payload),
        });
        let j: any;
        try { j = await r.json(); } catch { j = { erro: "Resposta sem JSON" }; }
        return { status: r.status, json: j ?? { erro: "Resposta sem JSON" } };
      };
      const erroRpc = (error: any) => {
        console.error(`[recebe-pedido] ${body.tipo}:`, error);
        if (error?.code === "22023" || error?.code === "P0001") {
          return jsonResponse(400, { ok: false, error: error.message });
        }
        if (error?.code === "42501") {
          return jsonResponse(403, { ok: false, error: error.message });
        }
        return jsonResponse(500, { ok: false, error: error?.message ?? String(error) });
      };
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const exigeUuid = (v: unknown, nome: string) =>
        typeof v === "string" && UUID_RE.test(v)
          ? null
          : jsonResponse(400, { ok: false, error: `${nome} inválido (uuid esperado).` });

      if (body.tipo === "balcao_cliente_buscar") {
        const { data, error } = await supabase.rpc("fn_balcao_cliente_buscar", { p_termo: body.termo ?? "" });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, clientes: data ?? [] });
      }

      if (body.tipo === "balcao_cds") {
        const { data, error } = await supabase.rpc("fn_balcao_cds");
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, cds: data ?? [] });
      }

      if (body.tipo === "balcao_estoque") {
        const centro = typeof body.centro_codigo === "string" ? body.centro_codigo.trim() : "";
        const { data, error } = centro
          ? await supabase.rpc("fn_balcao_estoque", { p_centro_codigo: centro })
          : await supabase.rpc("fn_balcao_estoque");
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, centro: centro || "SITE-SP", linhas: data ?? [] });
      }

      if (body.tipo === "balcao_produto_buscar") {
        const centro = typeof body.centro_codigo === "string" ? body.centro_codigo.trim() : "";
        const { data, error } = centro
          ? await supabase.rpc("fn_balcao_produto_buscar", { p_termo: body.termo ?? "", p_centro_codigo: centro })
          : await supabase.rpc("fn_balcao_produto_buscar", { p_termo: body.termo ?? "" });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, produtos: data ?? [] });
      }

      if (body.tipo === "balcao_cotar_transportadora") {
        const { data, error } = await supabase.rpc("fn_vd_cotar_transportadora", {
          p_cep: String(body.cep ?? body.endereco?.cep ?? ""),
          p_itens: Array.isArray(body.itens) ? body.itens : [],
          p_valor: body.valor ?? null,
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ...(data ?? {}) });
      }

      if (body.tipo === "balcao_calcular") {
        const itens = Array.isArray(body.itens) ? body.itens : [];
        const endereco = body.endereco ?? null;
        const cepDestino = String(endereco?.cep ?? "").replace(/\D/g, "");
        const cepValido = cepDestino.length === 8;
        const centroCodigo: string | null = body.centro_codigo ?? null;
        const centroOrigem = centroCodigo || "SITE-SP";
        let cotacao_id: string | null = null;
        let valida_ate: string | null = null;
        let correios_erro: string | null = null;
        let cotacoesCorreios: any[] = [];

        const [resModos, resModais, resCd, resServicos, resSite, resModoTipo] = await Promise.all([
          supabase.from("vd_modo_modal").select("modo, modal_codigo"),
          supabase.from("b2c_modal_entrega").select("codigo, sem_despacho, ativo").eq("ativo", true),
          supabase.from("centro_distribuicao").select("cep, tipo, poder_de_terceiro").eq("codigo", centroOrigem).maybeSingle(),
          supabase.from("correios_servico_codigo").select("servico,codigo_servico,rotulo,modo,expresso,ordem").eq("ativo", true).eq("oferece_venda", true).order("ordem"),
          supabase.from("centro_distribuicao").select("cep").eq("codigo", "SITE-SP").maybeSingle(),
          supabase.from("vd_modo_centro_tipo").select("modo, centro_tipo"),
        ]);
        if (resModos.error) return erroRpc(resModos.error);
        if (resModais.error) return erroRpc(resModais.error);
        if (resCd.error) return erroRpc(resCd.error);
        if (resServicos.error) return erroRpc(resServicos.error);
        if (resSite.error) return erroRpc(resSite.error);
        if (resModoTipo.error) return erroRpc(resModoTipo.error);
        const cd = resCd.data;
        const saiSiteSp = !!resSite.data?.cep && String(cd?.cep ?? "").replace(/\D/g, "") === String(resSite.data.cep).replace(/\D/g, "");
        const servicosCorreios = (resServicos.data ?? []).filter((s) => !s.expresso || saiSiteSp);
        const postalPorModo = new Map(servicosCorreios.map((s) => [s.modo, s]));
        const cdArmazemTerceiro = cd?.tipo === "armazem" && cd?.poder_de_terceiro === true;
        const modoTipo = resModoTipo.data ?? [];
        const modosRestritos = new Set(modoTipo.map((r) => r.modo));
        const modosDoTipoCd = new Set(modoTipo.filter((r) => r.centro_tipo === cd?.tipo).map((r) => r.modo));
        const modosDoTipo = (resModos.data ?? []).filter((m) => modosDoTipoCd.has(m.modo));
        const modosDoCentro = modosDoTipo.length > 0
          ? modosDoTipo
          : (resModos.data ?? []).filter((m) => !modosRestritos.has(m.modo));
        const modais = new Map((resModais.data ?? []).map((m) => [m.codigo, m]));
        const ordemAtual = ["retirada", ...servicosCorreios.map((s) => s.modo), "frete_fetely", "transportadora"];
        const modosValidos = modosDoCentro.filter((m) => {
          const modal = modais.get(m.modal_codigo);
          if (cdArmazemTerceiro) return m.modo === "transportadora" && !!modal && cepValido;
          if (m.modo === "transportadora") return false;
          if (m.modal_codigo === "CORREIOS" && !postalPorModo.has(m.modo)) return false;
          return modal && (modal.sem_despacho === true || (modal.sem_despacho === false && cepValido));
        }).sort((a, b) => {
          const ordemA = ordemAtual.indexOf(a.modo);
          const ordemB = ordemAtual.indexOf(b.modo);
          return (ordemA < 0 ? ordemAtual.length : ordemA) - (ordemB < 0 ? ordemAtual.length : ordemB)
            || a.modo.localeCompare(b.modo);
        });

        // VD-DATAS-SP-SC: data saindo da XPM SC, em paralelo; falha do lado SC nunca derruba a cotação SP.
        const naoExpressos = servicosCorreios.filter((s) => !s.expresso);
        const querSc = centroOrigem === "SITE-SP" && cepValido && !cdArmazemTerceiro
          && modosValidos.some((m) => naoExpressos.some((s) => s.modo === m.modo));
        const scPromise: Promise<{ cobre: boolean; erro: string | null; cotacoes: any[] }> | null = querSc ? (async () => {
          try {
            const itensCob = itens.map((i: any) => ({ sku: i?.sku, qtd: Number(i?.qtd ?? i?.quantidade ?? 0) }));
            const [cob, cdSc] = await Promise.all([
              supabase.rpc("fn_cobertura_por_cd", { p_itens: itensCob, p_canal: "VD" }),
              supabase.from("centro_distribuicao").select("cep").eq("codigo", "XPM-SC").maybeSingle(),
            ]);
            if (cob.error) return { cobre: false, erro: `cobertura: ${cob.error.message}`, cotacoes: [] };
            const cobre = ((cob.data ?? []) as any[]).some((c) => c.codigo === "XPM-SC" && c.cobre === true);
            if (!cobre) return { cobre: false, erro: null, cotacoes: [] };
            const cepSc = String(cdSc.data?.cep ?? "").replace(/\D/g, "");
            if (cdSc.error || cepSc.length !== 8) return { cobre: true, erro: cdSc.error?.message ?? "CEP da XPM-SC não cadastrado", cotacoes: [] };
            const r = await chamarInterna("correios-cotar", {
              cep_origem: cepSc, centro_codigo: "XPM-SC", cep_destino: cepDestino, peso_g: 300,
              servicos: naoExpressos.map((s) => s.codigo_servico),
            });
            if (r.json?.ok !== true) return { cobre: true, erro: r.json?.erro ?? r.json?.error ?? `correios-cotar HTTP ${r.status}`, cotacoes: [] };
            return { cobre: true, erro: null, cotacoes: r.json.cotacoes ?? [] };
          } catch (e) {
            return { cobre: false, erro: e instanceof Error ? e.message : String(e), cotacoes: [] };
          }
        })() : null;

        if (!cdArmazemTerceiro && modosValidos.some((m) => modais.get(m.modal_codigo)?.sem_despacho === false)) {
          const cepOrigem = String(cd?.cep ?? "").replace(/\D/g, "");
          if (cepOrigem.length !== 8) {
            correios_erro = `CEP de origem do ${centroOrigem} não cadastrado em centro_distribuicao.`;
          } else {
            const r = await chamarInterna("correios-cotar", {
              cep_origem: cepOrigem, cep_destino: cepDestino, itens, registrar: true, contexto: "venda_direta",
              servicos: servicosCorreios.map((s) => s.codigo_servico),
            });
            if (r.json?.ok === true) {
              cotacao_id = r.json.cotacao_id ?? null;
              valida_ate = r.json.valida_ate ?? null;
              cotacoesCorreios = r.json.cotacoes ?? [];
            } else {
              correios_erro = r.json?.erro ?? r.json?.error ?? `correios-cotar HTTP ${r.status}`;
            }
          }
        }

        const sc = scPromise ? await scPromise : null;
        const opcoes = (await Promise.all(modosValidos.map(async ({ modo }) => {
          const postal = postalPorModo.get(modo);
          const cotacao = postal ? cotacoesCorreios.find((c) => c.codigo === postal.codigo_servico || c.modo === modo || c.servico_dim === postal.servico || c.servico === postal.rotulo) : null;
          if (postal?.expresso && (!cotacao_id || cotacao?.preco == null || Number(cotacao.preco) <= 0 || cotacao.erro)) return null;
          const { data, error } = await supabase.rpc("fn_vd_calcular", {
            p_cliente: body.cliente ?? {},
            p_itens: itens,
            p_entrega: { modo, centro_codigo: centroOrigem, cotacao_id, endereco, beneficio: body.beneficio ?? null, transportadora_id: body.transportadora_id ?? null },
          });
          if (error) return { modo, ok: false, erro: error.message };
          const d: any = data ?? {};
          const frete = d.endereco_entrega?.frete;
          if (postal?.expresso && (frete?.gratis === true || !(Number(d.frete_cobrado) > 0))) {
            return { modo, ok: false, erro: "Serviço expresso exige frete cobrado, nunca grátis." };
          }
          return {
            modo, ok: true,
            valor_itens: d.valor_itens, desconto_pedido: d.desconto_pedido,
            frete_cobrado: d.frete_cobrado, valor_total: d.valor_total,
            prazo_dias: frete?.prazo_dias ?? null, gratis: frete?.gratis ?? false,
            transportadora_id: frete?.transportadora_id ?? null, transportadora_nome: frete?.transportadora_nome ?? null,
            fonte: frete?.fonte ?? null, avisos: d.avisos,
            ...(postal ? { data_prevista: cotacao?.data_prevista ?? frete?.data_prevista ?? null } : {}),
            ...(postal && !postal.expresso && sc ? { datas_por_cd: {
              "SITE-SP": cotacao?.data_prevista ?? frete?.data_prevista ?? null,
              "XPM-SC": sc.cotacoes.find((c) => c.codigo === postal.codigo_servico && !c.erro)?.data_prevista ?? null,
            } } : {}),
          };
        }))).filter((opcao) => opcao !== null);
        return jsonResponse(200, { ok: true, cotacao_id, valida_ate, correios_erro, opcoes,
          ...(sc ? { sc: { cobre: sc.cobre, erro: sc.erro } } : {}) });
      }

      if (body.tipo === "balcao_consulta_cep") {
        const cep = String(body.cep ?? "").replace(/\D/g, "");
        if (cep.length !== 8) return jsonResponse(400, { ok: false, error: "CEP inválido (8 dígitos)." });
        const [resCds, resServ] = await Promise.all([
          supabase.from("centro_distribuicao").select("codigo, cep").in("codigo", ["SITE-SP", "XPM-SC"]),
          supabase.from("correios_servico_codigo").select("codigo_servico,rotulo,modo,expresso,ordem").eq("ativo", true).eq("oferece_venda", true).order("ordem"),
        ]);
        if (resCds.error) return erroRpc(resCds.error);
        if (resServ.error) return erroRpc(resServ.error);
        const servs = resServ.data ?? [];
        const consultar = async (codigo: string, rotulo: string, lista: typeof servs) => {
          const base = { codigo, rotulo, data_postagem: null as string | null, servicos: [] as unknown[], erro: null as string | null };
          try {
            const cepO = String(resCds.data?.find((c) => c.codigo === codigo)?.cep ?? "").replace(/\D/g, "");
            if (cepO.length !== 8) return { ...base, erro: `CEP de origem do ${codigo} não cadastrado` };
            if (!lista.length) return { ...base, erro: "Nenhum serviço Correios ativo" };
            const r = await chamarInterna("correios-cotar", {
              cep_origem: cepO, centro_codigo: codigo, cep_destino: cep, peso_g: 300, servicos: lista.map((s) => s.codigo_servico),
            });
            if (r.json?.ok !== true) return { ...base, erro: r.json?.erro ?? r.json?.error ?? `correios-cotar HTTP ${r.status}` };
            const cot: any[] = r.json.cotacoes ?? [];
            return { ...base, data_postagem: cot[0]?.data_postagem ?? null, servicos: lista.map((s) => {
              const c = cot.find((x) => x.codigo === s.codigo_servico);
              return { modo: s.modo, rotulo: s.rotulo, expresso: s.expresso, prazo_dias: c?.prazo_dias ?? null, data_prevista: c?.data_prevista ?? null, erro: c ? (c.erro && /ERP-006|PRZ-008/.test(String(c.erro)) ? "Não atende este CEP" : c.erro ?? null) : "sem resposta" };
            }) };
          } catch (e) {
            return { ...base, erro: e instanceof Error ? e.message : String(e) };
          }
        };
        const centros = await Promise.all([
          consultar("SITE-SP", "Saindo de SP", servs),
          consultar("XPM-SC", "Saindo de SC", servs.filter((s) => !s.expresso)),
        ]);
        return jsonResponse(200, { ok: true, cep, centros });
      }

      // VD-MAQUININHA-CONCILIA-SAFRAPAY (05/12/2026): o balcão manda `entrega.nsu` na maquininha.
      // Grava em pedidos.nsu_maquininha (o banco confirma se casar com a venda Safrapay).
      // Ausente = nada muda; falha vira aviso, nunca desfaz o pedido.
      const gravarNsuMaquininha = async (pedidoId: string | undefined, meio: unknown) => {
        const bruto = body.entrega?.nsu;
        const nsu = typeof bruto === "number" ? String(bruto) : typeof bruto === "string" ? bruto.trim() : "";
        if (!pedidoId || !nsu || (meio !== undefined && meio !== null && meio !== "cartao_maquininha")) return {};
        const { data, error } = await supabase.rpc("fn_vd_gravar_nsu_maquininha", { p_pedido_id: pedidoId, p_nsu: nsu, p_origem: "fop" });
        if (error) return { nsu_aviso: error.message };
        const r: any = data ?? {};
        return { nsu_maquininha: r.nsu ?? nsu, pagamento_safrapay: { situacao: r.situacao ?? null, confirmado: r.confirmado === true, motivo: r.motivo ?? null } };
      };

      if (body.tipo === "balcao_criar") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id");
        if (inv) return inv;
        const expC = lerDataExpectativa(body);
        if (!expC.ok) return jsonResponse(400, { ok: false, error: expC.erro });
        const { data, error } = await supabase.rpc("fn_balcao_vd_criar", {
          p_fop_profile_id: body.fop_profile_id,
          p_vendedor_nome: body.vendedor_nome,
          p_vendedor_email: body.vendedor_email,
          p_cliente: body.cliente,
          p_itens: body.itens,
          p_entrega: body.entrega,
          p_pagamento: body.pagamento,
          p_observacao: body.observacao ?? null,
          p_bonificacao: body.bonificacao ?? null,
          p_data_expectativa_cliente: expC.valor,
        });
        if (error) return erroRpc(error);
        const res: any = data ?? {};
        let link_pagamento: string | null = res.link_pagamento ?? null;
        let link_erro: string | null = null;
        let link_expira_em: string | null = null;
        let max_parcelas: number | null = null;
        let pagamento_link_id: string | null = null;
        const regra = res.pagamento ?? body.pagamento;
        const linkSafra = regra === "cartao" || regra === "pix_safra";
        if (linkSafra) {
          const r = await chamarInterna("safrapay-link", {
            pedido_id: res.pedido_id, forcar_novo: false,
            ...(body.max_parcelas ? { max_parcelas: body.max_parcelas } : {}),
          });
          if (r.json?.ok) {
            link_pagamento = r.json.url ?? null;
            link_expira_em = r.json.expira_em ?? null;
            max_parcelas = r.json.max_parcelas ?? null;
            pagamento_link_id = r.json.pagamento_link_id ?? null;
          } else {
            // Não desfaz o pedido: o vendedor gera de novo por balcao_link.
            link_erro = r.json?.erro ?? r.json?.error ?? `safrapay-link HTTP ${r.status}`;
            console.error("[recebe-pedido] balcao_criar: link falhou", res.pedido_id, link_erro);
          }
        }
        const nsuInfo = await gravarNsuMaquininha(res.pedido_id, regra);
        return jsonResponse(200, {
          ok: true, ...res, ...nsuInfo, link_pagamento, link_erro,
          ...(linkSafra ? {
            link_expira_em, max_parcelas, url: link_pagamento, expira_em: link_expira_em,
            meio: regra === "pix_safra" ? "pix" : "cartao", pagamento_link_id,
          } : {}),
        });
      }

      if (body.tipo === "balcao_bonif_motivos") {
        const { data, error } = await supabase.rpc("fn_balcao_bonificacao_motivos");
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, motivos: data ?? [] });
      }

      if (body.tipo === "balcao_meus_pedidos") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_balcao_meus_pedidos", {
          p_fop_profile_id: body.fop_profile_id, p_dias: body.dias ?? 90,
          p_escopo: body.escopo === "todos" ? "todos" : "meus",
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, pedidos: data ?? [] });
      }

      if (body.tipo === "balcao_link") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data: vend, error: eV } = await supabase
          .from("vendedores").select("id").eq("fop_profile_id", body.fop_profile_id);
        if (eV) return erroRpc(eV);
        const vendIds = (vend ?? []).map((v: any) => v.id);
        if (vendIds.length === 0) return jsonResponse(403, { ok: false, error: "Pedido não é deste vendedor." });
        const { data: ped, error: eP } = await supabase
          .from("pedidos").select("id, regra_pagamento_id")
          .eq("id", body.pedido_id).eq("origem", "venda_direta").in("vendedor_id", vendIds).maybeSingle();
        if (eP) return erroRpc(eP);
        if (!ped) return jsonResponse(403, { ok: false, error: "Pedido não é deste vendedor." });

        const { data: regra, error: eRegra } = await supabase.from("regras_pagamento_pedido")
          .select("codigo").eq("id", ped.regra_pagamento_id).single();
        if (eRegra) return erroRpc(eRegra);
        if (!regra) return jsonResponse(400, { ok: false, error: "Pedido sem regra de pagamento." });

        if (regra.codigo === "pix") {
          const { data: g, error: eG } = await supabase
            .from("vw_venda_direta_gestao").select("link_pagamento").eq("id", body.pedido_id).maybeSingle();
          if (eG) return erroRpc(eG);
          return jsonResponse(200, { ok: true, meio: "pix", url: (g as any)?.link_pagamento ?? null });
        }

        const r = await chamarInterna("safrapay-link", {
          pedido_id: body.pedido_id, forcar_novo: body.forcar_novo === true,
          ...(body.max_parcelas ? { max_parcelas: body.max_parcelas } : {}),
        });
        return jsonResponse(r.status, {
          ...r.json,
          ...(r.json?.ok && regra.codigo === "pix_safra" ? { meio: "pix" } : {}),
        });
      }

      if (body.tipo === "balcao_declarar_pagamento") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        // A RPC valida o dono e recusa pix_safra pela regra persistida (não pelo body).
        // A confirmação desse instrumento pertence exclusivamente ao safrapay-link-sync.
        const { data, error } = await supabase.rpc("fn_balcao_declarar_pagamento", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_nsu: typeof body.nsu === "string" && body.nsu.trim() ? body.nsu.trim() : null,
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      // ── Balcão: abrir/editar pedido (27/10/2026) ──
      // Regra toda no banco (fn_balcao_*): só o vendedor dono edita; janela por pedido_edicao_campo.
      const linkSafraSePreciso = async (res: any, pedidoId: string) => {
        const meio = res?.pagamento ?? res?.meio;
        const precisa = res?.precisa_novo_link_pix === true || res?.precisa_novo_link_cartao === true ||
          ((meio === "cartao" || meio === "pix_safra") &&
            (res?.pagamento_refeito === true || res?.meio_trocado === true ||
              (res?.meio_anterior !== undefined && res?.meio_anterior !== meio)));
        if (!precisa) return { link_pagamento: res?.link_pagamento ?? null, link_erro: null as string | null };
        const r = await chamarInterna("safrapay-link", { pedido_id: pedidoId, forcar_novo: true });
        if (r.json?.ok) return {
          link_pagamento: r.json.url ?? null, link_erro: null, link_expira_em: r.json.expira_em ?? null,
          url: r.json.url ?? null, expira_em: r.json.expira_em ?? null,
          meio: meio === "pix_safra" || res?.precisa_novo_link_pix === true ? "pix" : "cartao",
          pagamento_link_id: r.json.pagamento_link_id ?? null,
        };
        const link_erro = r.json?.erro ?? r.json?.error ?? `safrapay-link HTTP ${r.status}`;
        console.error("[recebe-pedido] balcao edicao: link falhou", pedidoId, link_erro);
        return { link_pagamento: null, link_erro };
      };

      if (body.tipo === "balcao_detalhe") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_balcao_pedido_detalhe", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      if (body.tipo === "balcao_editar") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const expE = lerDataExpectativa(body);
        if (!expE.ok) return jsonResponse(400, { ok: false, error: expE.erro });
        const { data, error } = await supabase.rpc("fn_balcao_vd_editar", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_itens: body.itens, p_entrega: body.entrega, p_observacao: body.observacao ?? null,
          p_motivo: body.motivo ?? "", p_meio: body.meio ?? null,
          // Ausente = mantém a data atual; null/"" = remove.
          p_data_expectativa_cliente: expE.valor, p_alterar_expectativa: expE.informado,
        });
        if (error) return erroRpc(error);
        const res: any = data ?? {};
        const nsuInfo = await gravarNsuMaquininha(body.pedido_id, res.pagamento ?? res.meio ?? body.meio ?? null);
        return jsonResponse(200, { ok: true, ...res, ...nsuInfo, ...(await linkSafraSePreciso(res, body.pedido_id)) });
      }

      if (body.tipo === "balcao_trocar_meio") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_balcao_vd_trocar_meio", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_meio: body.meio, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        const res: any = data ?? {};
        return jsonResponse(200, { ok: true, ...res, ...(await linkSafraSePreciso(res, body.pedido_id)) });
      }

      if (body.tipo === "balcao_cancelar") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_balcao_vd_cancelar", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        const res: any = data ?? {};
        // Cancelamento já gravado: o disparo do sync só antecipa o cancelamento do link/PIX no Safra.
        // Falha aqui nunca desfaz o pedido; o cron das próximas rodadas cancela o link de qualquer forma.
        let aviso_link: string | null = null;
        try {
          const { data: segredo, error: eSeg } = await supabase.rpc("get_vault_secret", { p_name: "SYNC_CRON_SECRET" });
          if (eSeg || !segredo) throw new Error(`SYNC_CRON_SECRET indisponível: ${eSeg?.message ?? "vazio"}`);
          const r = await fetch(`${supabaseUrl}/functions/v1/safrapay-link-sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-cron-secret": String(segredo), apikey: serviceRoleKey },
            body: JSON.stringify({ pedido_id: body.pedido_id }),
          });
          const j: any = await r.json().catch(() => ({}));
          if (!r.ok || j?.ok === false) throw new Error(j?.erro ?? j?.error ?? `safrapay-link-sync HTTP ${r.status}`);
        } catch (e) {
          aviso_link = e instanceof Error ? e.message : String(e);
          console.error("[recebe-pedido] balcao_cancelar: sync do link falhou", body.pedido_id, aviso_link);
        }
        return jsonResponse(200, { ok: true, ...res, ...(aviso_link ? { aviso_link } : {}) });
      }

      if (body.tipo === "balcao_cliente_atualizar") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_balcao_cliente_atualizar", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_cliente: body.cliente ?? {}, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }
      // ── fim Balcão editar ──

      return jsonResponse(400, { ok: false, error: `tipo '${body.tipo}' desconhecido.` });
    }
    // ── fim branches balcao_* ──

    // ── Branches: b2b_* — edição de pedido B2B pelo FOP (30/10/2026) ──
    // Autenticação já validada acima via FOP_INBOUND_TOKEN. Regra toda no banco (fn_fop_b2b_*).
    if (typeof body?.tipo === "string" && body.tipo.startsWith("b2b_")) {
      const erroRpc = (error: any) => {
        console.error(`[recebe-pedido] ${body.tipo}:`, error);
        if (error?.code === "22023" || error?.code === "P0001") {
          return jsonResponse(400, { ok: false, error: error.message });
        }
        if (error?.code === "42501") {
          return jsonResponse(403, { ok: false, error: error.message });
        }
        return jsonResponse(500, { ok: false, error: error?.message ?? String(error) });
      };
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const exigeUuid = (v: unknown, nome: string) =>
        typeof v === "string" && UUID_RE.test(v)
          ? null
          : jsonResponse(400, { ok: false, error: `${nome} inválido (uuid esperado).` });

      if (body.tipo === "b2b_permissoes") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_fop_b2b_permissoes", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      if (body.tipo === "b2b_editar_itens") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_fop_b2b_editar_itens", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_itens: body.itens, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      if (body.tipo === "b2b_frete") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_fop_b2b_frete", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_valor_frete: body.valor_frete, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      if (body.tipo === "b2b_trocar_pagamento") {
        const inv = exigeUuid(body.fop_profile_id, "fop_profile_id") ?? exigeUuid(body.pedido_id, "pedido_id");
        if (inv) return inv;
        const { data, error } = await supabase.rpc("fn_fop_b2b_trocar_pagamento", {
          p_fop_profile_id: body.fop_profile_id, p_pedido_id: body.pedido_id,
          p_condicao_slug: body.condicao_slug, p_motivo: body.motivo ?? "",
        });
        if (error) return erroRpc(error);
        return jsonResponse(200, { ok: true, ...((data as any) ?? {}) });
      }

      return jsonResponse(400, { ok: false, error: `tipo '${body.tipo}' desconhecido.` });
    }
    // ── fim branches b2b_* ──

    // ── Branch: leitura do Farol de Pedidos (chamado pelo FOP) ──
    // Autenticação já validada acima via FOP_INBOUND_TOKEN
    if (body.tipo === "farol") {
      const { data: pedidos, error: errPedidos } = await supabase
        .from("vw_pedidos_farol")
        .select("*");
      if (errPedidos) {
        console.error("[recebe-pedido] farol: erro lendo vw_pedidos_farol", errPedidos);
        return jsonResponse(500, { error: errPedidos.message });
      }

      const { data: regua, error: errRegua } = await supabase
        .from("sla_fase_pedido")
        .select("estagio, ordem, tipo_sla, sla_dias")
        .eq("ativo", true)
        .order("ordem", { ascending: true });
      if (errRegua) {
        console.error("[recebe-pedido] farol: erro lendo sla_fase_pedido", errRegua);
        return jsonResponse(500, { error: errRegua.message });
      }

      console.log(`[recebe-pedido] farol: ${pedidos?.length ?? 0} pedidos, ${regua?.length ?? 0} fases`);
      return jsonResponse(200, { pedidos: pedidos ?? [], regua: regua ?? [] });
    }
// ── fim branch farol ──

// ── Branch: leitura do Farol B2C (chamado pelo FOP) ──
// Autenticação já validada acima via FOP_INBOUND_TOKEN
if (body.tipo === "farol_b2c") {
  const { data: pedidosB2c, error: errB2c } = await supabase
    .from("vw_gestao_b2c")
    .select("*")
    .neq("estagio_derivado", "cancelado");

  if (errB2c) {
    console.error("[recebe-pedido] farol_b2c: erro lendo vw_gestao_b2c", errB2c);
    return jsonResponse(500, { error: errB2c.message });
  }

  console.log(`[recebe-pedido] farol_b2c: ${pedidosB2c?.length ?? 0} pedidos`);
  return jsonResponse(200, { pedidos: pedidosB2c ?? [] });
}
// ── fim branch farol_b2c ──

// ── Branch: canal_criar — nova mensagem do comercial (FOP → SNCF) ──
if (body.tipo === "canal_criar") {
  const sncfPedidoId = body?.sncf_pedido_id as string | undefined;
  const texto = body?.texto as string | undefined;
  const autorNome = body?.autor_nome as string | undefined;

  if (!sncfPedidoId || !texto?.trim()) {
    return jsonResponse(400, { error: "sncf_pedido_id e texto são obrigatórios" });
  }

  const { data: resultado, error: errEvento } = await (supabase as any)
    .rpc("registrar_evento_pedido", {
      p_pedido_id: sncfPedidoId,
      p_tipo_evento: "msg_comercial",
      p_descricao: texto.trim(),
      p_metadata: autorNome ? { autor_nome: autorNome } : null,
    });

  if (errEvento) {
    console.error("[recebe-pedido] canal_criar: erro ao registrar evento", errEvento);
    return jsonResponse(500, { error: "Erro ao registrar mensagem" });
  }

  return jsonResponse(200, { ok: true, evento_id: (resultado as any)?.evento_id ?? null });
}
// ── fim branch canal_criar ──

// ── Branch: canal_listar — listar msgs + marcar lidas pelo FOP ──
if (body.tipo === "canal_listar") {
  const sncfPedidoId = body?.sncf_pedido_id as string | undefined;
  if (!sncfPedidoId) {
    return jsonResponse(400, { error: "sncf_pedido_id é obrigatório" });
  }

  const { data: eventos, error: errEventos } = await (supabase as any)
    .from("pedido_eventos")
    .select("id, tipo_evento, descricao, metadata, operador_id, criado_em, lida_fop")
    .eq("pedido_id", sncfPedidoId)
    .in("tipo_evento", ["msg_comercial", "msg_sops"])
    .order("criado_em", { ascending: true });

  if (errEventos) {
    console.error("[recebe-pedido] canal_listar: erro ao listar eventos", errEventos);
    return jsonResponse(500, { error: "Erro ao listar mensagens" });
  }

  const { error: errMarcaLida } = await (supabase as any)
    .from("pedido_eventos")
    .update({ lida_fop: true })
    .eq("pedido_id", sncfPedidoId)
    .eq("tipo_evento", "msg_sops")
    .eq("lida_fop", false);

  if (errMarcaLida) {
    console.error("[recebe-pedido] canal_listar: erro ao marcar lidas", errMarcaLida);
  }

  return jsonResponse(200, { ok: true, eventos: eventos ?? [] });
}
// ── fim branch canal_listar ──

// ── Branch: canal_badges — contagem de msg_sops não lidas por pedido ──
if (body.tipo === "canal_badges") {
  const { data: naoLidas, error: errBadges } = await (supabase as any)
    .from("pedido_eventos")
    .select("pedido_id")
    .eq("tipo_evento", "msg_sops")
    .eq("lida_fop", false);

  if (errBadges) {
    console.error("[recebe-pedido] canal_badges: erro ao buscar badges", errBadges);
    return jsonResponse(500, { error: "Erro ao buscar badges" });
  }

  const badges: Record<string, number> = {};
  for (const row of ((naoLidas ?? []) as any[])) {
    const pid = row.pedido_id as string;
    badges[pid] = (badges[pid] ?? 0) + 1;
  }

  return jsonResponse(200, { ok: true, badges });
}
// ── fim branch canal_badges ──

// ── Branch: ficha_pendencias — portão de publicação do cadastro no FOP ──
// Autenticação já validada acima via FOP_INBOUND_TOKEN
if (body.tipo === "ficha_pendencias") {
  const skus = Array.isArray(body.skus)
    ? body.skus.map((s: unknown) => String(s).trim()).filter(Boolean)
    : [];

  let q = (supabase as any)
    .from("vw_produto_ficha_pendencias")
    .select("sku, cod_cadastro, colecao, nome_comercial, campo, bloco, dono");
  if (skus.length > 0) q = q.in("sku", skus);

  const { data: pendencias, error: errPend } = await q;
  if (errPend) {
    console.error("[recebe-pedido] ficha_pendencias: erro na query", errPend);
    return jsonResponse(500, { error: errPend.message });
  }

  return jsonResponse(200, { ok: true, pendencias: pendencias ?? [] });
}
// ── fim branch ficha_pendencias ──

// ── Branch: catalogo_espelho — leitura do espelho de produtos (FOP mestre) ──
// Autenticação já validada acima via FOP_INBOUND_TOKEN
if (body.tipo === "catalogo_espelho") {
  const cods = Array.isArray(body.cods)
    ? body.cods.map((c: unknown) => String(c).trim()).filter(Boolean)
    : [];

  if (cods.length > 0) {
    const { data: produtos, error: errProdutos } = await supabase
      .from("sncf_produtos")
      .select(
        "cod_cadastro, sku, fase, nome_comercial, preco_atacado, ean, dun, atualizado_em"
      )
      .in("cod_cadastro", cods);

    if (errProdutos) {
      console.error("[recebe-pedido] catalogo_espelho:", errProdutos);
      return jsonResponse(500, { error: errProdutos.message });
    }

    return jsonResponse(200, {
      ok: true,
      modo: "por_cods",
      produtos: produtos ?? [],
    });
  }

  const {
    data: linhas,
    error: errInventario,
    count,
  } = await supabase
    .from("sncf_produtos")
    .select("cod_cadastro", { count: "exact" })
    .order("cod_cadastro", { ascending: true })
    .range(0, 49999);

  if (errInventario) {
    console.error("[recebe-pedido] catalogo_espelho:", errInventario);
    return jsonResponse(500, { error: errInventario.message });
  }

  const totalLinhas = (linhas ?? []).length;
  const totalBanco = count ?? totalLinhas;

  if (totalBanco !== totalLinhas) {
    console.error(
      `[recebe-pedido] catalogo_espelho: inventário truncado — banco tem ${totalBanco} linhas, leitura devolveu ${totalLinhas}. Aumentar o range.`
    );
    return jsonResponse(500, {
      error: `catalogo_espelho: inventário truncado — banco tem ${totalBanco} linhas, leitura devolveu ${totalLinhas}. Aumentar o range.`,
    });
  }

  const codsValidos = (linhas ?? [])
    .map((l: any) => l.cod_cadastro)
    .filter((c: unknown) => c !== null && c !== undefined);

  return jsonResponse(200, {
    ok: true,
    modo: "inventario",
    total_banco: totalBanco,
    total_linhas: totalLinhas,
    cods: codsValidos,
  });
}
// ── fim branch catalogo_espelho ──

// ── Branch: espelho de dimensões e matriz campo × fase do produto ─────
// ESPELHO: o mestre da matriz campo x fase e da dimensao de fase e o FOP
// (produto_fase_ficha / produto_fase_dim). Aqui so se recebe. Alterar
// exigencia e' no FOP.
// Autenticação já validada acima via FOP_INBOUND_TOKEN
if (body.tipo === "dimensoes_produto") {
  const fases = Array.isArray(body.fases) ? body.fases : [];
  const ficha = Array.isArray(body.ficha) ? body.ficha : [];

  // Payload vazio quase certamente é falha de leitura no FOP. Apagar a matriz
  // inteira por causa disso seria catastrófico — é ela que dita o portão de fase.
  if (fases.length === 0 || ficha.length === 0) {
    return jsonResponse(400, {
      error: "Payload inválido",
      detalhe: "fases e ficha são obrigatórios e não podem ser vazios",
    });
  }

  const camposRecebidos = ficha.map((f: any) => f.campo).filter((c: unknown) => typeof c === "string" && c.length > 0);
  const slugsRecebidos = fases.map((f: any) => f.slug).filter((s: unknown) => typeof s === "string" && s.length > 0);

  // 1. Remove campos órfãos da matriz antes de mexer nas fases (FK segura).
  if (camposRecebidos.length > 0) {
    const { error: errLimpaFicha } = await (supabase as any)
      .from("produto_ficha_nascimento")
      .delete()
      // Campos com porta_escrita 'sncf' (Meli, cor Shopee…) não existem no FOP: nunca são órfãos.
      .or("porta_escrita.is.null,porta_escrita.neq.sncf")
      .not("campo", "in", `(${camposRecebidos.map((c: string) => `"${c}"`).join(",")})`);
    if (errLimpaFicha) {
      console.error("[recebe-pedido] dimensoes_produto: erro ao limpar ficha órfã", errLimpaFicha);
      return jsonResponse(500, { error: errLimpaFicha.message });
    }
  }

  // 2. Upsert das fases.
  const { error: errUpsertFases } = await (supabase as any)
    .from("produto_fase_dim")
    .upsert(
      fases.map((f: any) => ({
        slug: f.slug,
        nome: f.nome,
        ordem: f.ordem,
        visivel_catalogo: f.visivel_catalogo,
        descricao: f.descricao ?? null,
      })),
      { onConflict: "slug" }
    );
  if (errUpsertFases) {
    console.error("[recebe-pedido] dimensoes_produto: erro ao upsert fases", errUpsertFases);
    return jsonResponse(500, { error: errUpsertFases.message });
  }

  // 3. Remove fases órfãs (só depois que a matriz já foi ajustada).
  if (slugsRecebidos.length > 0) {
    const { error: errLimpaFases } = await (supabase as any)
      .from("produto_fase_dim")
      .delete()
      .not("slug", "in", `(${slugsRecebidos.map((s: string) => `"${s}"`).join(",")})`);
    if (errLimpaFases) {
      console.error("[recebe-pedido] dimensoes_produto: erro ao limpar fases órfãs", errLimpaFases);
      return jsonResponse(500, { error: errLimpaFases.message });
    }
  }

  // 4. Upsert da matriz campo × fase.
  const { error: errUpsertFicha } = await (supabase as any)
    .from("produto_ficha_nascimento")
    .upsert(
      ficha.map((f: any) => ({
        campo: f.campo,
        bloco: f.bloco,
        dono: f.dono,
        fase_exigida: f.fase_exigida,
        obrigatorio: f.obrigatorio,
        ordem: f.ordem,
        descricao: f.descricao ?? null,
      })),
      { onConflict: "campo" }
    );
  if (errUpsertFicha) {
    console.error("[recebe-pedido] dimensoes_produto: erro ao upsert ficha", errUpsertFicha);
    return jsonResponse(500, { error: errUpsertFicha.message });
  }

  console.log(`[recebe-pedido] dimensoes_produto: ${fases.length} fases, ${ficha.length} campos espelhados`);
  return jsonResponse(200, { ok: true, fases: fases.length, ficha: ficha.length });
}
// ── fim branch dimensoes_produto ──


    // ── Branch: sincronização de catálogo de produtos ─────────────────────
    // Autenticação já validada acima via FOP_INBOUND_TOKEN
    if (body.tipo === "catalogo" && Array.isArray(body.produtos)) {
      // FAIL-LOUD: campo que o FOP manda e o mapeamento nao conhece nao pode sumir
      // calado. Aviso no log (uma linha por execucao, nao por produto).
      const CAMPOS_CONHECIDOS = new Set([
        "sku", "cod_cadastro", "fase", "ean", "dun",
        "nome_comercial", "nome_completo", "marca", "linha", "grupo", "tipo",
        "departamento", "categoria", "colecao", "cor_nome", "cor", "estampa",
        "tamanho_numero", "descricao_produto", "tipo_embalagem", "material",
        "material_descritivo", "ncm", "cest", "origem_fisc", "origem_prod",
        "preco_atacado", "preco_varejo", "preco_site", "peso_g", "multiplos", "ativo",
        "altura_cm", "largura_cm", "profundidade_cm",
        "canal_venda", "familia", "qtd_kit",
        "meta_descricao", "tamanho_ref", "sub_colecao", "sub_colecao2",
        "descricao_colecao", "numero_vela", "is_vela_numerica",
      ]);
      const desconhecidos = new Set<string>();
      for (const p of body.produtos) {
        if (p && typeof p === "object") {
          for (const k of Object.keys(p)) {
            if (!CAMPOS_CONHECIDOS.has(k)) desconhecidos.add(k);
          }
        }
      }
      if (desconhecidos.size > 0) {
        console.warn(
          `[recebe-pedido] catálogo: campos do payload sem destino no mapeamento (descartados): ${[...desconhecidos].sort().join(", ")}`
        );
      }

      const payload = body.produtos.map((p: any) => ({
        sku: p.sku,
        cod_cadastro: p.cod_cadastro,
        fase: p.fase,
        ean: p.ean,
        dun: p.dun,
        nome_comercial: p.nome_comercial,
        nome_completo: p.nome_completo,
        marca: p.marca,
        linha: p.linha,
        grupo: p.grupo,
        tipo: p.tipo,
        departamento: p.departamento,
        categoria: p.categoria,
        colecao: p.colecao,
        cor_nome: p.cor_nome,
        // cor e estampa sao os atributos DISCRIMINANTES do produto. Alimentam
        // fn_gerar_nome_operacional(), que monta o nome_operacional usado pela separacao
        // (vw_xpm_cad_item) e pela NF. Sem eles, SKUs de nome comercial identico voltam
        // a ser indistinguiveis para quem separa (causa do PED-2122). Nao remover.
        cor: p.cor,
        estampa: p.estampa,
        tamanho_numero: p.tamanho_numero,
        descricao_produto: p.descricao_produto,
        tipo_embalagem: p.tipo_embalagem,
        material: p.material,
        material_descritivo: p.material_descritivo,
        ncm: p.ncm,
        cest: p.cest,
        origem_fisc: p.origem_fisc,
        origem_prod: p.origem_prod,
        preco_atacado: p.preco_atacado,
        preco_varejo: p.preco_varejo,
        // 06/10/2026: preço de venda no site/Shopify B2C, pass-through igual aos
        // demais numéricos. fn_upsert_catalogo recebe e grava o campo novo.
        preco_site: p.preco_site,
        peso_g: p.peso_g,
        multiplos: p.multiplos,
        ativo: p.ativo,
        altura_cm: p.altura_cm,
        largura_cm: p.largura_cm,
        profundidade_cm: p.profundidade_cm,
        // v8.1: canal de venda (ambos/b2b/b2c/nulo), familia e qtd_kit. Os tres
        // chegavam no payload do FOP e eram descartados aqui em silencio — o sync
        // respondia sucesso e a coluna ficava nula. Nao remover.
        canal_venda: p.canal_venda,
        familia: p.familia,
        qtd_kit: p.qtd_kit,
        // 01/10/2026: sete campos que o FOP tinha preenchidos e nunca enviava. Coluna criada
        // em sncf_produtos e linha acrescentada em fn_upsert_catalogo na mesma data.
        // Nao remover: campo que sai daqui volta a sumir calado.
        meta_descricao: p.meta_descricao,
        tamanho_ref: p.tamanho_ref,
        sub_colecao: p.sub_colecao,
        sub_colecao2: p.sub_colecao2,
        descricao_colecao: p.descricao_colecao,
        numero_vela: p.numero_vela,
        is_vela_numerica: p.is_vela_numerica,
      }));

      // AUSÊNCIA-NÃO-É-APAGAMENTO vive na RPC (lei do banco), não aqui. Upsert direto em
      // sncf_produtos está PROIBIDO neste branch: o lote do PostgREST unifica colunas e
      // chave ausente viraria null sobrescrevendo (bug pego em teste E2E 06/09/2026).
      const { data: resultado, error: upsertErr } = await supabase.rpc("fn_upsert_catalogo", {
        p_produtos: payload,
      });

      if (upsertErr) {
        console.error("[recebe-pedido] upsert catálogo:", upsertErr);
        return jsonResponse(500, { error: upsertErr.message });
      }

      // OPERACIONAL-DERIVA-DO-COMERCIAL: nome_operacional nunca e digitado, e sempre
      // derivado de grupo/tipo/colecao/tamanho + o discriminante declarado por colecao
      // em colecao_regra_nome. Regerar aqui garante que catalogo novo ja nasce correto.
      const skusLote: string[] = body.produtos
        .map((p: any) => p.sku)
        .filter((s: any) => typeof s === "string" && s.length > 0);
      if (skusLote.length > 0) {
        const { error: nomeErr } = await (supabase as any).rpc("regerar_nome_operacional", {
          p_skus: skusLote,
        });
        if (nomeErr) {
          console.error("[recebe-pedido] regerar_nome_operacional:", nomeErr);
          return jsonResponse(500, {
            error: `Falha ao regerar nome_operacional: ${nomeErr.message}`,
            details: nomeErr.details ?? null,
            hint: nomeErr.hint ?? null,
          });
        }
      }

      const resumo = (resultado as any) ?? {};
      console.log(`[recebe-pedido] catálogo: ${resumo.recebidos ?? body.produtos.length} produtos processados`);
      return jsonResponse(200, {
        ok: true,
        recebidos: resumo.recebidos ?? body.produtos.length,
        inseridos: resumo.inseridos ?? 0,
        atualizados: resumo.atualizados ?? 0,
      });
    }
    // ─────────────────────────────────────────────────────────────────────

    const obrigatorios = [
      "cnpj",
      "id_externo",
      "data_pedido",
      "valor_bruto",
      "valor_liquido",
      "condicao_solicitada",
      "forma_solicitada",
    ];
    const faltando = obrigatorios.filter((f) => body[f] === undefined || body[f] === null);
    if (faltando.length > 0) {
      return jsonResponse(400, {
        error: "Campos obrigatórios ausentes",
        campos_faltando: faltando,
      });
    }

    // Normaliza itens_json: FOP envia preco_unitario; canônico interno do SNCF é valor_unitario.
    // Garante que valor_unitario sempre exista, preservando preco_unitario para compatibilidade.
    if (Array.isArray(body.itens_json)) {
      body.itens_json = body.itens_json.map((it: any) => ({
        ...it,
        valor_unitario: it.valor_unitario ?? it.preco_unitario ?? null,
      }));
    }

    const { data, error } = await supabase.rpc("receber_pedido_externo", {
      // Originais (12)
      p_cnpj: body.cnpj,
      p_id_externo: body.id_externo,
      p_data_pedido: body.data_pedido,
      p_valor_bruto: body.valor_bruto,
      p_valor_liquido: body.valor_liquido,
      p_condicao_solicitada: body.condicao_solicitada,
      p_forma_solicitada: body.forma_solicitada,
      p_desconto_pct: body.desconto_pct ?? null,
      p_vendedor: body.vendedor ?? null,
      p_origem: body.origem ?? null,
      p_itens_json: body.itens_json ?? null,
      p_recebido_via: body.recebido_via ?? "api",
      // Novos: dados cadastrais do cliente (todos opcionais, repassados se vierem)
      p_razao_social: body.razao_social ?? null,
      p_nome_fantasia: body.nome_fantasia ?? null,
      p_inscricao_estadual: body.inscricao_estadual ?? null,
      p_isento_ie: body.isento_ie ?? null,
      p_situacao_cadastral: body.situacao_cadastral ?? null,
      p_cep: body.cep ?? null,
      p_logradouro: body.logradouro ?? null,
      p_numero: body.numero ?? null,
      p_complemento: body.complemento ?? null,
      p_bairro: body.bairro ?? null,
      p_cidade: body.cidade ?? null,
      p_uf: body.uf ?? null,
      p_telefone: body.telefone ?? null,
      p_email: body.email ?? null,
      p_endereco_entrega: body.endereco_entrega ?? null,
      p_contatos: body.contatos ?? null,
      p_segmento: body.segmento ?? null,
      p_regiao_atuacao: body.regiao_atuacao ?? null,
      p_canal_fop: body.canal_fop ?? null,
      p_tags: body.tags ?? null,
      p_observacao: body.observacao ?? null,
      p_premissas: body.premissas ?? null,
      p_observacao_pedido: body.observacao_pedido ?? null,
      p_observacao_cliente: body.observacao_cliente ?? null,
      // INSTRUCAO-EXPEDICAO-TODOS-CANAIS: só manda quando veio com texto.
      p_instrucao_expedicao: typeof body.instrucao_expedicao === "string" && body.instrucao_expedicao.trim() ? body.instrucao_expedicao.trim() : null,
    });

    if (error) {
      const erroDoCliente = error.code === "22023";
      console.error("[recebe-pedido] Erro na RPC", {
        code: error.code,
        message: error.message,
        id_externo: body.id_externo,
      });
      return jsonResponse(erroDoCliente ? 400 : 500, {
        error: error.message,
        code: error.code,
      });
    }

    // Persiste frete e descontos (RPC não tem esses params — UPDATE direto pós-inserção)
    const valorFreteFinal      = Number(body.valor_frete ?? 0);
    const descontoCelebraValor = Number(body.desconto_celebra_valor ?? 0);
    const bonusPixValor        = Number(body.bonus_pix_valor        ?? 0);

    const veioAcrescimoIE =
      body.acrescimo_ie_valor !== undefined || body.acrescimo_ie_aplicado !== undefined;
    const acrescimoIeValor = Number(body.acrescimo_ie_valor ?? 0);
    const acrescimoIePct = body.acrescimo_ie_pct != null ? Number(body.acrescimo_ie_pct) : null;
    const acrescimoIeOrigem = acrescimoIeValor > 0 ? "fop_declarado" : null;

    if (body.frete_tipo != null || valorFreteFinal > 0 || descontoCelebraValor > 0 || bonusPixValor > 0) {
      await supabase.from("pedidos").update({
        valor_frete:            valorFreteFinal,
        frete_tipo:             body.frete_tipo ?? null,
        ...(descontoCelebraValor > 0 ? { desconto_celebra_valor: descontoCelebraValor } : {}),
        ...(bonusPixValor        > 0 ? { bonus_pix_valor:        bonusPixValor        } : {}),
      }).eq("id", data.pedido_id);
    }

    await supabase.from("pedidos").update({
      ...(veioAcrescimoIE ? {
        acrescimo_ie_valor:  acrescimoIeValor,
        acrescimo_ie_pct:    acrescimoIePct,
        acrescimo_ie_origem: acrescimoIeOrigem,
      } : {}),
      snapshot_original: {
        valor_bruto:             body.valor_bruto,
        valor_liquido:           body.valor_liquido,
        valor_frete:             valorFreteFinal,
        frete_tipo:              body.frete_tipo ?? null,
        desconto_celebra_valor:  descontoCelebraValor,
        bonus_pix_valor:         bonusPixValor,
        itens_json:              body.itens_json ?? null,
        gravado_em:              new Date().toISOString(),
        acrescimo_ie_valor:    veioAcrescimoIE ? acrescimoIeValor : null,
        acrescimo_ie_pct:      veioAcrescimoIE ? acrescimoIePct : null,
        acrescimo_ie_aplicado: veioAcrescimoIE ? body.acrescimo_ie_aplicado === true : null,
      },
    }).eq("id", data.pedido_id);

    // Resolve vendedor pós-inserção (RPC não pode ser alterada — função separada no banco)
    let vendedorResolvido: string | null = null;
    try {
      const { data: vendedorData, error: vendedorError } = await supabase.rpc(
        "resolver_vendedor_pedido",
        {
          p_pedido_id: data.pedido_id,
          p_fop_profile_id: body.vendedor_id ?? null,
          p_vendedor_nome: body.vendedor ?? null,
          p_vendedor_email: body.vendedor_email ?? null,
          p_vendedor_tipo: body.vendedor_tipo ?? null,
        }
      );

      if (vendedorError) {
        console.error("[recebe-pedido] Falha ao resolver vendedor", {
          pedido_id: data.pedido_id,
          id_externo: body.id_externo,
          error: vendedorError.message,
        });
      } else if (vendedorData === null) {
        console.warn("[recebe-pedido] Vendedor nao resolvido", {
          id_externo: body.id_externo,
          vendedor: body.vendedor,
        });
      } else {
        vendedorResolvido = vendedorData as string;
      }
    } catch (vendedorErr) {
      console.error("[recebe-pedido] Falha ao resolver vendedor", {
        pedido_id: data.pedido_id,
        id_externo: body.id_externo,
        error: (vendedorErr as Error).message,
      });
    }

    console.log("[recebe-pedido] Sucesso", {
      id_externo: body.id_externo,
      pedido_id: data?.pedido_id,
      status: data?.status,
      estagio: data?.estagio_inicial,
      vendedor_resolvido: vendedorResolvido,
    });

    return jsonResponse(200, data);
  } catch (e) {
    const err = e as Error;
    console.error("[recebe-pedido] Exceção não tratada", err);
    return jsonResponse(500, { error: "Erro interno: " + err.message });
  }
});
