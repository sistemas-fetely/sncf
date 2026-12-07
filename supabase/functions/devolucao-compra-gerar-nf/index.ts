// DEV-COMPRA-ROCABELLA-179043: emissão única de NF de devolução de compra como RASCUNHO no Bling.
// Ações: conferir (só leitura), gerar (POST /nfe uma vez, sem retry, com read-back), transmitir (separada, manual).
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exigirAcao } from "../_shared/permissao-acao.ts";
import { ensureFreshToken, makeBlingClient } from "../_shared/bling/bling-client.ts";
import { resolverProdutoBling } from "../_shared/bling/resolver-produto.ts";
import { CHAVE_ORIGEM, DESTINATARIO, ITENS, MARCADOR, TOTAL_PRODUTOS, TRANSPORTE, divergenciasLidas, payloadDevolucaoCompra, resolverItens } from "./gerar.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const msg = (e: unknown) => e instanceof Error ? e.message : String((e as any)?.message ?? e);
const Body = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("conferir") }),
  z.object({ acao: z.literal("gerar"), natureza_id: z.number().int().positive(), loja_id: z.number().int().positive() }),
  z.object({ acao: z.literal("transmitir"), bling_nfe_id: z.number().int().positive() }),
  z.object({ acao: z.literal("ler"), bling_nfe_id: z.number().int().positive(), natureza_id: z.number().int().positive() }),
  z.object({ acao: z.literal("reparar"), bling_nfe_id: z.literal(27643038668), natureza_id: z.number().int().positive() }),
  z.object({ acao: z.literal("reativar_cards") }),
  z.object({ acao: z.literal("reinativar_cards") }),
]);
const BACKUP = "backup_bling_cards_dev_compra_d008_20261207";
const BLING_IDS_ESPERADOS = { min: 16746060995, max: 16746061055 };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    // Chamada interna (sem tela): x-cron-secret = Vault SYNC_CRON_SECRET, mesmo padrão do vd-nf-sync; senão super_admin.
    const cron = req.headers.get("x-cron-secret");
    let cronOk = false;
    if (cron) {
      const { data, error } = await db.rpc("get_vault_secret", { p_name: "SYNC_CRON_SECRET" });
      if (error || typeof data !== "string" || !data || cron !== data) return json({ ok: false, erro: "x-cron-secret inválido" }, 401);
      cronOk = true;
    }
    const gate = cronOk ? { ok: true, userId: null, status: 200, erro: null } : await exigirAcao(db, req.headers.get("Authorization"), "acao.enviar_bling", "emitir NF de devolução de compra");
    if (!gate.ok) return json({ ok: false, erro: gate.erro }, gate.status);
    if (gate.userId) {
      const { data: sa } = await db.rpc("has_role", { _user_id: gate.userId, _role: "super_admin" });
      if (sa !== true) return json({ ok: false, erro: "Emissão avulsa restrita a super_admin." }, 403);
    }
    const p = Body.safeParse(await req.json().catch(() => null));
    if (!p.success) return json({ ok: false, erro: p.error.flatten() }, 400);
    const { data: cfg, error: ce } = await db.from("integracoes_config").select("*").eq("sistema", "bling").maybeSingle();
    if (ce) throw ce;
    if (!cfg?.access_token) return json({ ok: false, erro: "Bling não conectado." }, 409);
    const bling = makeBlingClient(db, cfg, await ensureFreshToken(db, cfg));
    const b = p.data;

    if (b.acao === "reativar_cards" || b.acao === "reinativar_cards") {
      const { data: bk, error: be } = await db.from(BACKUP).select("*");
      if (be) throw be;
      if (b.acao === "reativar_cards") {
        let backup = bk ?? [];
        if (!backup.length) {
          // 1) grava a situação atual de cada card antes de qualquer mudança
          const linhas = [];
          for (const i of ITENS) {
            const r = await resolverProdutoBling(db, i.sku);
            if (!r.bling_id) return json({ ok: false, erro: `${i.sku}: sem bling_id no resolver — nada alterado.`, resolver: r }, 409);
            const id = Number(r.bling_id);
            if (id < BLING_IDS_ESPERADOS.min || id > BLING_IDS_ESPERADOS.max) return json({ ok: false, erro: `${i.sku}: bling_id ${id} fora da faixa esperada — nada alterado.` }, 409);
            const prod = (await bling.get(`/produtos/${id}`))?.data;
            if (!prod?.situacao) return json({ ok: false, erro: `${i.sku}: situação do card ${id} não lida — nada alterado.` }, 502);
            linhas.push({ bling_id: id, sku: i.sku, situacao: String(prod.situacao) });
          }
          const { error } = await db.from(BACKUP).insert(linhas);
          if (error) throw error;
          backup = linhas;
        }
        const res = [];
        for (const c of backup) {
          let erro: string | null = null;
          try { await bling.patch(`/produtos/${c.bling_id}/situacoes`, { situacao: "A" }); } catch (e) { erro = msg(e).slice(0, 200); }
          const lida = (await bling.get(`/produtos/${c.bling_id}`))?.data?.situacao ?? null;
          res.push({ bling_id: c.bling_id, sku: c.sku, situacao_backup: c.situacao, situacao_lida: lida, erro });
        }
        await db.from(BACKUP).update({ reativado_em: new Date().toISOString() }).in("bling_id", res.filter(r => r.situacao_lida === "A").map(r => r.bling_id));
        return json({ ok: res.every(r => r.situacao_lida === "A"), cards: res });
      }
      if (!bk?.length) return json({ ok: false, erro: "Backup vazio — nada a restaurar." }, 409);
      const res = [];
      for (const c of bk) {
        let erro: string | null = null;
        try { await bling.patch(`/produtos/${c.bling_id}/situacoes`, { situacao: c.situacao }); } catch (e) { erro = msg(e).slice(0, 200); }
        const lida = (await bling.get(`/produtos/${c.bling_id}`))?.data?.situacao ?? null;
        res.push({ bling_id: c.bling_id, sku: c.sku, situacao_backup: c.situacao, situacao_lida: lida, erro });
      }
      await db.from(BACKUP).update({ restaurado_em: new Date().toISOString() }).in("bling_id", res.filter(r => r.situacao_lida === r.situacao_backup).map(r => r.bling_id));
      return json({ ok: res.every(r => r.situacao_lida === r.situacao_backup), cards: res });
    }

    if (b.acao === "ler") {
      const nf = (await bling.get(`/nfe/${b.bling_nfe_id}`))?.data;
      await new Promise(r => setTimeout(r, 400));
      let nat: any = null;
      try { nat = (await bling.get(`/naturezas-operacoes/${b.natureza_id}/regras`))?.data ?? null; } catch (e) { nat = { erro: msg(e).slice(0, 200) }; }
      return json({ ok: true, nf, natureza: nat, divergencias: nf ? divergenciasLidas(nf, b.natureza_id) : null });
    }
    if (b.acao === "reparar") {
      // Reparo no lugar (padrão repararNfDireta): mantém número/série, nunca recria; só rascunho sem protocolo.
      const nf = (await bling.get(`/nfe/${b.bling_nfe_id}`))?.data;
      if (!nf || String(nf.contato?.numeroDocumento ?? "").replace(/\D/g, "") !== DESTINATARIO.numeroDocumento) return json({ ok: false, erro: "NF não é a devolução da Rocabella — nada alterado." }, 409);
      if (String(nf.chaveAcesso ?? "").trim() || String(nf.protocolo ?? "").trim() || Number(nf.situacao) !== 1) return json({ ok: false, erro: `NF em situação ${nf.situacao}; reparo recusado.` }, 409);
      const { data: produtos, error: pe } = await db.from("sncf_produtos").select("sku,codigo_externo,ncm").in("sku", ITENS.map(i => i.sku));
      if (pe) throw pe;
      const { data: bkc, error: bke } = await db.from(BACKUP).select("bling_id,sku");
      if (bke) throw bke;
      const desc = new Map((nf.itens ?? []).map((i: any) => [String(i.codigo), String(i.descricao)]));
      const mapa = new Map<string, { id: number; descricao: string }>();
      for (const c of bkc ?? []) { const cod = (produtos ?? []).find((p: any) => p.sku === c.sku)?.codigo_externo; mapa.set(c.sku, { id: Number(c.bling_id), descricao: desc.get(String(cod)) ?? c.sku }); }
      const base: any = payloadDevolucaoCompra({ naturezaId: b.natureza_id, lojaId: Number(nf.loja?.id), itens: resolverItens(produtos ?? [], mapa) });
      // Read-back devolve transporte.volumes[]; documento referenciado em formas aceitas pela v3.
      base.transporte = { ...TRANSPORTE, volumes: [TRANSPORTE.volume] };
      base.documentosReferenciados = [{ modelo: "55", chaveAcesso: CHAVE_ORIGEM }];
      base.dataOperacao = nf.dataOperacao;
      const payload = { ...base, numero: nf.numero, serie: nf.serie };
      await new Promise(r => setTimeout(r, 1500));
      let resp: any = null;
      try { resp = await bling.put(`/nfe/${b.bling_nfe_id}`, payload, { retry: false }); } catch (e) { return json({ ok: false, erro: msg(e).slice(0, 1500) }, 502); }
      await new Promise(r => setTimeout(r, 600));
      const lida = (await bling.get(`/nfe/${b.bling_nfe_id}`))?.data;
      if (String(lida?.numero ?? "") !== String(nf.numero)) return json({ ok: false, erro: `Número mudou (${nf.numero} → ${lida?.numero}) — confira no Bling.`, lida }, 502);
      return json({ ok: true, resposta: resp, nf: lida });
    }
    if (b.acao === "transmitir") {
      const nf = (await bling.get(`/nfe/${b.bling_nfe_id}`))?.data;
      if (!nf || !String(nf.observacoes ?? "").includes(MARCADOR) || Number(nf.finalidade) !== 4) return json({ ok: false, erro: "NF não é a devolução D008/26 — nada transmitido." }, 409);
      await bling.post(`/nfe/${b.bling_nfe_id}/enviar`, {}, { retry: false });
      const lida = (await bling.get(`/nfe/${b.bling_nfe_id}`))?.data;
      return json({ ok: true, bling_nfe_id: b.bling_nfe_id, numero: lida?.numero, situacao: lida?.situacao });
    }

    // Duplicidade: rascunho/NF anterior para a Rocabella com o marcador do processo.
    const existentes: any[] = [];
    for (let pagina = 1; pagina <= 3; pagina++) {
      const r = await bling.get(`/nfe?tipo=1&dataEmissaoInicial=2026-12-01&limite=100&pagina=${pagina}`);
      const lista: any[] = r?.data ?? [];
      for (const n of lista) if (String(n.contato?.numeroDocumento ?? "").replace(/\D/g, "") === DESTINATARIO.numeroDocumento) existentes.push({ id: n.id, numero: n.numero, situacao: n.situacao, valorNota: n.valorNota });
      if (lista.length < 100) break;
    }

    if (b.acao === "conferir") {
      const naturezas: any[] = [];
      for (let pagina = 1; pagina <= 5; pagina++) {
        const r = await bling.get(`/naturezas-operacoes?limite=100&pagina=${pagina}`);
        const lista: any[] = r?.data ?? [];
        naturezas.push(...lista);
        if (lista.length < 100) break;
      }
      const contato = (await bling.get(`/contatos/${DESTINATARIO.id}`))?.data;
      const { data: cds } = await db.from("centro_distribuicao").select("codigo,cnpj_emitente");
      const { data: lojas } = await db.from("expedicao_b2b_cd").select("centro_codigo,loja_bling_id");
      let entrada: any = null;
      try {
        const r = await bling.get(`/nfe?tipo=0&dataEmissaoInicial=2026-11-17&dataEmissaoFinal=2026-11-30&limite=100`);
        entrada = (r?.data ?? []).filter((n: any) => String(n.numero ?? "").replace(/^0+/, "") === "179043");
      } catch (e) { entrada = { erro: msg(e) }; }
      const produtos_bling = [];
      for (const i of ITENS) {
        const r = await resolverProdutoBling(db, i.sku);
        produtos_bling.push({ sku: i.sku, ok: r.ok, bling_id: r.bling_id ?? null, como: r.como ?? null, card_inativo: r.card_inativo ?? false, motivo: r.motivo ?? null });
      }
      return json({
        ok: true, produtos_bling, total_produtos_esperado: TOTAL_PRODUTOS, existentes_rocabella: existentes,
        naturezas: naturezas.map(n => ({ id: n.id, descricao: n.descricao, situacao: n.situacao, padrao: n.padrao })),
        contato: { id: contato?.id, nome: contato?.nome, numeroDocumento: contato?.numeroDocumento, situacao: contato?.situacao, uf: contato?.endereco?.geral?.uf, municipio: contato?.endereco?.geral?.municipio },
        cds, lojas, entrada_179043_no_bling: entrada,
      });
    }

    // gerar
    {
      const marcadas = [];
      for (const e of existentes) {
        const nf = (await bling.get(`/nfe/${e.id}`))?.data;
        if (String(nf?.observacoes ?? "").includes(MARCADOR)) marcadas.push(e);
      }
      if (marcadas.length) return json({ ok: false, erro: "Já existe NF para a Rocabella com o processo D008/26 — nada foi criado.", marcadas }, 409);
    }
    let nat: any = null;
    for (let pagina = 1; pagina <= 5 && !nat; pagina++) {
      const lista: any[] = (await bling.get(`/naturezas-operacoes?limite=100&pagina=${pagina}`))?.data ?? [];
      nat = lista.find(n => Number(n.id) === b.natureza_id && Number(n.situacao) === 1) ?? null;
      if (lista.length < 100) break;
    }
    if (!nat) return json({ ok: false, erro: "Natureza não encontrada no Bling — nada foi criado." }, 409);
    const { data: produtos, error: pe } = await db.from("sncf_produtos").select("sku,codigo_externo,ncm").in("sku", ITENS.map(i => i.sku));
    if (pe) throw pe;
    const { data: backupCards } = await db.from(BACKUP).select("bling_id,sku");
    const mapa = new Map<string, { id: number; descricao: string }>();
    for (const i of ITENS) {
      // Card reativado temporariamente: o espelho local ainda diz inativo, então vale o backup + situação lida ao vivo.
      const bkc = (backupCards ?? []).find((c: any) => c.sku === i.sku);
      const r = bkc ? null : await resolverProdutoBling(db, i.sku);
      const blingId = bkc ? Number(bkc.bling_id) : Number(r?.ok ? r.bling_id : 0);
      if (!blingId) throw new Error(`Produto ${i.sku}: ${r?.motivo ?? "sem vínculo ativo no Bling"} — nada foi criado.`);
      let prod: any = null;
      try { prod = (await bling.get(`/produtos/${blingId}`))?.data; }
      catch (e) { throw new Error(`Produto ${i.sku}: card Bling ${blingId} não lido (${msg(e).slice(0, 80)}) — nada foi criado.`); }
      if (prod?.situacao !== "A") throw new Error(`Produto ${i.sku}: card Bling ${blingId} não está ativo (${prod?.situacao}) — nada foi criado.`);
      mapa.set(i.sku, { id: blingId, descricao: String(prod?.nome ?? i.sku) });
    }
    const payload = payloadDevolucaoCompra({ naturezaId: b.natureza_id, lojaId: b.loja_id, itens: resolverItens(produtos ?? [], mapa) });
    // Pausa antes do POST único: 18 leituras seguidas estouravam o limite de 3 req/s e o POST voltava 429 (nada criado).
    await new Promise(r => setTimeout(r, 2000));
    const resp = await bling.post("/nfe", payload, { retry: false });
    const id = Number(resp?.data?.id);
    if (!Number.isSafeInteger(id) || id <= 0) return json({ ok: false, erro: "Bling não confirmou o id — confira no Bling antes de tentar de novo.", resposta: resp }, 502);
    console.log(`devolucao-compra D008/26 criada id ${id}`);
    const nf = (await bling.get(`/nfe/${id}`))?.data;
    return json({
      ok: true, bling_nfe_id: id, alertas_post: resp?.data?.alertas ?? null, natureza: { id: nat.id, descricao: nat.descricao },
      lida: nf ? {
        numero: nf.numero, serie: nf.serie, situacao: nf.situacao, finalidade: nf.finalidade, tipo: nf.tipo, loja: nf.loja, naturezaOperacao: nf.naturezaOperacao,
        contato: { id: nf.contato?.id, nome: nf.contato?.nome, numeroDocumento: nf.contato?.numeroDocumento },
        valorNota: nf.valorNota, valorProdutos: nf.valorProdutos ?? nf.totalProdutos, valorIcms: nf.valorIcms, valorIpi: nf.valorIpi, totais: nf.totais ?? null,
        itens: (nf.itens ?? []).map((i: any) => ({ codigo: i.codigo, cfop: i.cfop, quantidade: i.quantidade, valor: i.valor, origem: i.origem, impostos: i.impostos ?? i.tributos ?? null })),
        transporte: nf.transporte, documentoReferenciado: nf.documentoReferenciado ?? nf.documentosReferenciados ?? null, observacoes: nf.observacoes,
        chaves_lidas: Object.keys(nf),
      } : null,
      divergencias: nf ? divergenciasLidas(nf, b.natureza_id) : ["leitura de volta falhou"],
      esperado: { transporte: TRANSPORTE, total_produtos: TOTAL_PRODUTOS },
    }, 201);
  } catch (e) { return json({ ok: false, erro: msg(e) }, 500); }
});
