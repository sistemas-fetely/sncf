// Safrapay Link de Pagamento (cartão) para a Venda Direta e pedidos B2B.
// B2B: valor/parcelas nascem do portão; permissão acao.cobranca_gerar_link.
// Cria (ou devolve o vigente) link de pagamento de um pedido. Usuário autenticado.
// NUNCA loga nem devolve o MerchantToken ou o accessToken.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders as corsBase } from "npm:@supabase/supabase-js@2/cors";

// BUG 23/11/2026: front chama com region: SaEast1, que envia o header x-region;
// o corsHeaders padrão não o aceita e o preflight falha no navegador.
const corsHeaders = { ...corsBase, "Access-Control-Allow-Headers": `${corsBase["Access-Control-Allow-Headers"] ?? "authorization, x-client-info, apikey, content-type"}, x-region` };
import { registrarTrilhaSafra, substituirTrilhaSafra } from "../_shared/safrapay-trilha.ts";
import { opcoesLinkTitulo, reaproveitarLinkTitulo, meiosLinkTitulo } from "./titulo.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const dig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const txt = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s ? s : null;
};

async function lerCorpo(r: Response): Promise<any> {
  const t = await r.text();
  try {
    return t ? JSON.parse(t) : null;
  } catch {
    return { texto: t.slice(0, 2000) };
  }
}

function msgApi(corpo: any, status: number): string {
  const m =
    corpo?.errors?.map?.((e: any) => e?.message ?? e?.description ?? JSON.stringify(e)).join("; ") ||
    corpo?.message || corpo?.error || corpo?.title || corpo?.texto;
  return `Safrapay HTTP ${status}${m ? `: ${typeof m === "string" ? m : JSON.stringify(m)}` : ""}`;
}

function montarCustomer(parceiro: any, pedido: any, avisos: string[]) {
  const nome = txt(parceiro?.razao_social) ?? txt(parceiro?.nome_fantasia) ?? txt(pedido?.cliente_nome_snapshot);
  const cpf = dig(parceiro?.cpf ?? parceiro?.cnpj);
  if (!nome || (cpf.length !== 11 && cpf.length !== 14)) {
    avisos.push("Cliente sem nome ou CPF/CNPJ válido — link criado sem dados do comprador.");
    return undefined;
  }
  const c: any = { name: nome, document: cpf, documentType: cpf.length === 14 ? 2 : 1 } // 1 = CPF, 2 = CNPJ;
  const email = txt(parceiro?.email);
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) c.email = email;
  let tel = dig(parceiro?.telefone);
  if (tel.startsWith("55") && tel.length >= 12) tel = tel.slice(2);
  if (tel.length === 10 || tel.length === 11) {
    c.phone = { countryCode: "55", areaCode: tel.slice(0, 2), number: tel.slice(2), type: 1 };
  }
  const ee = pedido?.endereco_entrega && typeof pedido.endereco_entrega === "object" ? pedido.endereco_entrega : null;
  const src = ee && dig(ee.cep).length === 8
    ? {
        street: ee.logradouro ?? ee.rua ?? ee.endereco, number: ee.numero, neighborhood: ee.bairro,
        city: ee.cidade ?? ee.municipio, state: ee.uf ?? ee.estado, zip: ee.cep, complement: ee.complemento,
      }
    : {
        street: parceiro?.logradouro, number: parceiro?.numero, neighborhood: parceiro?.bairro,
        city: parceiro?.cidade, state: parceiro?.uf, zip: parceiro?.cep, complement: parceiro?.endereco_complemento,
      };
  const zip = dig(src.zip);
  if (txt(src.street) && txt(src.number) && txt(src.neighborhood) && txt(src.city) && txt(src.state) && zip.length === 8) {
    c.address = {
      street: txt(src.street), number: txt(src.number), neighborhood: txt(src.neighborhood),
      city: txt(src.city), state: String(src.state).trim().toUpperCase().slice(0, 2), country: "BR", zipCode: zip,
      ...(txt(src.complement) ? { complement: txt(src.complement) } : {}),
    };
  }
  return c;
}

/** Lê supportedPaymentTypes (strings, ou objetos por compatibilidade) e diz se "Credit" está disponível. */
function temTipo(corpo: any, nome: string): boolean {
  const lista: any[] = corpo?.supportedPaymentTypes ?? corpo?.data?.supportedPaymentTypes ?? corpo?.paymentTypes ?? (Array.isArray(corpo) ? corpo : []);
  if (!Array.isArray(lista)) return false;
  return lista.some((t) => {
    const v = typeof t === "string" ? t : (t?.name ?? t?.type ?? t?.value ?? t?.code ?? "");
    return String(v).trim().toLowerCase() === nome;
  });
}
function temCredito(corpo: any): boolean {
  return temTipo(corpo, "credit");
}

/** DELETE no Safra falhou só porque o link já não é pagável (expirado/cancelado/pago)? */
function deleteToleravel(status: number, corpo: any): boolean {
  if (status === 404 || status === 410) return true;
  const m = JSON.stringify(corpo ?? "").toLowerCase();
  return /expir|cancel|paid|pago|already|j[aá] /.test(m);
}

/** Fim do dia (23:59:59 BRT) da data de vencimento do título = validade do link. */
function fimDoDiaBRT(data: string): Date {
  return new Date(`${data}T23:59:59-03:00`);
}

async function gerarLinkTitulo(ctx: {
  sb: any; cfg: any; amb: string; apiBase: string; portal: string; segredo: string; merchantId: string;
  userId: string | null; tituloId: string; maxParcelas: unknown; forcarNovo: boolean;
}): Promise<Response> {
  const { sb, cfg, amb, apiBase, portal, segredo, merchantId, userId, tituloId, forcarNovo } = ctx;
  const { data: tit, error: eT } = await sb.from("titulo_a_receber")
    .select("id, numero_titulo, pedido_id, parceiro_id, status, tipo_pagamento, valor_atual, data_vencimento_atual")
    .eq("id", tituloId).maybeSingle();
  if (eT) return json({ ok: false, erro: `Ler título: ${eT.message}` }, 500);
  if (!tit) return json({ ok: false, erro: "Título não encontrado." }, 404);
  if (tit.status !== "aberto") return json({ ok: false, erro: `Título não está aberto (status ${tit.status}).` }, 409);
  const opcoes = opcoesLinkTitulo(tit.tipo_pagamento, cfg.pix_no_link, ctx.maxParcelas);
  if (opcoes.erro) return json({ ok: false, erro: opcoes.erro, ...(opcoes.desligado ? { desligado: true } : {}) }, opcoes.status);
  const { ehPix, maxParcelas, meio, meioPedido, tipos } = opcoes;
  const valor = Math.round(Number(tit.valor_atual ?? 0) * 100) / 100;
  const amount = Math.round(valor * 100);
  if (!(amount > 0)) return json({ ok: false, erro: "Título sem valor a cobrar." }, 409);
  const expira = fimDoDiaBRT(String(tit.data_vencimento_atual));
  const agora = Date.now();
  if (!(expira.getTime() > agora)) return json({ ok: false, erro: "Vencimento do título já passou — o link nasceria vencido." }, 409);

  const { data: pedido, error: eP } = await sb.from("pedidos")
    .select("id, id_externo, parceiro_id, endereco_entrega, cliente_nome_snapshot").eq("id", tit.pedido_id).maybeSingle();
  if (eP) return json({ ok: false, erro: `Ler pedido: ${eP.message}` }, 500);

  const { data: vig, error: eV } = await sb.from("pagamento_link").select("*")
    .eq("titulo_id", tituloId).in("status", ["criando", "aberto"]);
  if (eV) return json({ ok: false, erro: `Ler links: ${eV.message}` }, 500);
  const anteriores: any[] = [];
  for (const l of vig ?? []) {
    const valido = l.status === "aberto" && l.expira_em && new Date(l.expira_em).getTime() > agora;
    if (valido && reaproveitarLinkTitulo(l, meio, maxParcelas, valor, forcarNovo, agora)) {
      return json({ ok: true, url: l.url, expira_em: l.expira_em, max_parcelas: l.max_parcelas, meio: meioPedido, pagamento_link_id: l.id, reaproveitado: true });
    }
    if (l.status === "criando" && !forcarNovo && new Date(l.criado_em).getTime() > agora - 2 * 60_000) {
      return json({ ok: false, erro: "Já há um link sendo criado para este título. Tente em instantes." }, 409);
    }
    anteriores.push(l);
  }

  let linha: { id: string } | null = null;
  const falhar = async (erro: string, status = 502) => {
    if (linha) await sb.from("pagamento_link").update({ status: "erro", erro }).eq("id", linha.id);
    console.error("[safrapay-link] titulo erro", { titulo_id: tituloId, erro });
    return json(linha ? { ok: false, erro, pagamento_link_id: linha.id } : { ok: false, erro }, status);
  };

  try {
    let parceiro: any = null;
    const parceiroId = tit.parceiro_id ?? pedido?.parceiro_id ?? null;
    if (parceiroId) {
      const { data: pc, error: ePc } = await sb.from("parceiros_comerciais")
        .select("razao_social, nome_fantasia, cpf, cnpj, email, telefone, cep, logradouro, numero, bairro, cidade, uf, endereco_complemento")
        .eq("id", parceiroId).maybeSingle();
      if (ePc) return await falhar(`Ler cliente: ${ePc.message}`, 500);
      parceiro = pc;
    }
    const emailCli = txt(parceiro?.email);
    if (!emailCli || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailCli)) return await falhar("Cliente sem email cadastrado", 422);

    const { data: merchantToken, error: eTok } = await sb.rpc("get_vault_secret", { p_name: segredo });
    if (eTok || !merchantToken) return await falhar(`MerchantToken indisponível (${segredo}).`, 500);
    const rAuth = await fetch(`${apiBase}/v2/merchant/auth`, { method: "POST", headers: { Authorization: String(merchantToken), "Content-Type": "application/json" } });
    const cAuth = await lerCorpo(rAuth);
    const accessToken = cAuth?.accessToken ?? cAuth?.data?.accessToken;
    if (!rAuth.ok || !accessToken) return await falhar(`Autenticação: ${msgApi(cAuth, rAuth.status)}`);
    const h = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };

    const avisos: string[] = [];
    const rT = await fetch(`${apiBase}/v2/paymentlink/paymentTypes`, { headers: h });
    const cT = await lerCorpo(rT);
    if (!rT.ok) return await falhar(`Consultar tipos de pagamento: ${msgApi(cT, rT.status)}`);
    if (!ehPix && !temCredito(cT)) return await falhar("Tipo Credit não disponível para este estabelecimento");

    // Nunca dois links pagáveis para o mesmo título.
    for (const ant of anteriores) {
      let statusAnt = "cancelado";
      if (ant.status === "aberto" && ant.gateway_link_id) {
        if (!merchantId) return await falhar(`merchant_id_${amb} ausente em safrapay_config — não dá para cancelar o link anterior.`, 500);
        const rD = await fetch(`${apiBase}/v2/smartcheckout/${encodeURIComponent(String(ant.gateway_link_id))}`, {
          method: "DELETE", headers: { Authorization: `Bearer ${accessToken}`, MerchantId: merchantId },
        });
        const cD = await lerCorpo(rD);
        if (!rD.ok) {
          if (!deleteToleravel(rD.status, cD)) return await falhar(`Cancelar link anterior no Safra (${ant.gateway_link_id}): ${msgApi(cD, rD.status)}`);
          statusAnt = "expirado";
          avisos.push(`Link anterior ${ant.gateway_link_id} já não estava ativo no Safra.`);
        }
      }
      const { error } = await sb.from("pagamento_link").update({ status: statusAnt }).eq("id", ant.id);
      if (error) return await falhar(`Encerrar link anterior: ${error.message}`, 500);
    }

    const { data: linhaNova, error: eIns } = await sb.from("pagamento_link").insert({
      criado_por: userId, pedido_id: tit.pedido_id, provisao_id: null, titulo_id: tituloId, gateway: "safrapay", ambiente: amb,
      valor, max_parcelas: maxParcelas, expira_em: expira.toISOString(), status: "criando", meio,
    }).select("id").single();
    if (eIns) return await falhar(`Registrar link: ${eIns.message}`, 409);
    if (!linhaNova) return await falhar("Registrar link: nenhum registro retornado", 500);
    linha = linhaNova;

    const customer = montarCustomer(parceiro, pedido, avisos);
    const codigo = String(tit.numero_titulo ?? pedido?.id_externo ?? tituloId);
    const r = await fetch(`${apiBase}/v2/paymentlink`, {
      method: "POST", headers: h,
      body: JSON.stringify({
        amount, description: `Fetely · ${codigo}`, orderCode: codigo, expiration: expira.toISOString(),
        maxInstallmentNumber: maxParcelas, paymentSupportedTypes: tipos, ...(customer ? { customer } : {}),
      }),
    });
    const c = await lerCorpo(r);
    const d = c?.data ?? c;
    const linkId = d?.id ?? d?.paymentLinkId;
    const rel = d?.smartCheckoutUrl;
    if (!r.ok || c?.success === false || !linkId || !rel) return await falhar(`Criar link: ${msgApi(c, r.status)}`);

    // PIX de título também confere os meios efetivos: nunca entregar um link só de cartão.
    let meiosEfetivos: string[] | null = null;
    if (ehPix) {
      meiosEfetivos = meiosLinkTitulo(d);
      if (!meiosEfetivos) {
        const rDet = await fetch(`${apiBase}/v2/smartcheckout/${encodeURIComponent(String(linkId))}/detail`, { headers: h });
        const cDet = await lerCorpo(rDet);
        meiosEfetivos = meiosLinkTitulo(cDet?.smartCheckout ?? cDet?.data?.smartCheckout ?? cDet?.data ?? cDet);
        if (!rDet.ok || !meiosEfetivos) return await falhar(`Conferir meios do link: ${msgApi(cDet, rDet.status)}`);
      }
      if (!meiosEfetivos.some((nome) => nome.toLowerCase() === "pix")) {
        let notaCancel = "";
        if (merchantId) {
          const rC = await fetch(`${apiBase}/v2/smartcheckout/${encodeURIComponent(String(linkId))}`, {
            method: "DELETE", headers: { Authorization: `Bearer ${accessToken}`, MerchantId: merchantId },
          });
          if (!rC.ok) {
            const cC = await lerCorpo(rC);
            if (!deleteToleravel(rC.status, cC)) notaCancel = ` · falha ao cancelar o link no Safra: ${msgApi(cC, rC.status)}`;
          }
        } else notaCancel = " · merchant_id ausente — o link não pôde ser cancelado no Safra";
        return await falhar(`Safrapay não habilitou Pix neste link (aceitou: ${meiosEfetivos.join(", ")})${notaCancel}`);
      }
    }

    const urlFinal = /^https?:\/\//.test(String(rel)) ? String(rel) : `${portal}${String(rel).startsWith("/") ? "" : "/"}${rel}`;
    const expiraFinal = d?.expiration ? new Date(d.expiration).toISOString() : expira.toISOString();
    const { error: eUp } = await sb.from("pagamento_link").update({
      status: "aberto", gateway_link_id: String(linkId), url: urlFinal, expira_em: expiraFinal, max_parcelas: maxParcelas, erro: null,
      resposta_criacao: { id: linkId, smartCheckoutUrl: rel, expiration: d?.expiration ?? null, status: d?.status ?? null, meio_pedido: meioPedido, origem: "titulo", ...(ehPix ? { paymentSupportedTypes: meiosEfetivos } : {}), avisos },
    }).eq("id", linhaNova.id);
    if (eUp) return json({ ok: false, erro: `Link criado na Safrapay mas não gravado: ${eUp.message}` }, 500);
    return json({ ok: true, url: urlFinal, expira_em: expiraFinal, max_parcelas: maxParcelas, valor, meio: meioPedido, pagamento_link_id: linhaNova.id, titulo_id: tituloId, avisos });
  } catch (e) {
    return await falhar(e instanceof Error ? e.message : String(e));
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ ok: false, erro: "Não autorizado: token ausente." }, 401);
  // Chamada interna da porta do FOP (Balcão B2C): só Venda Direta.
  const interna = auth?.slice(7).trim() === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") && req.headers.get("x-chamador") === "recebe-pedido-balcao";
  let userId: string | null = null;
  let slugOk: string | null = null;
  let slugsPermitidos = new Set<string>();
  if (interna) {
    slugsPermitidos = new Set(["tela.venda_direta_novo"]);
    slugOk = "tela.venda_direta_novo";
  } else {
    const { data: u, error: eU } = await sb.auth.getUser(auth.slice(7).trim());
    if (eU || !u?.user) return json({ ok: false, erro: "Não autorizado: sessão inválida." }, 401);
    userId = u.user.id;

    const sbUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    for (const slug of ["tela.venda_direta_novo", "tela.venda_direta_gestao", "acao.cobranca_gerar_link"]) {
      const { data, error } = await sbUser.rpc("tem_permissao", { p_slug: slug });
      if (error) return json({ ok: false, erro: `Falha ao avaliar permissão ${slug}: ${error.message}` }, 500);
      if (data === true) { slugsPermitidos.add(slug); slugOk ??= slug; }
    }
  }

  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, erro: "Corpo JSON inválido." }, 400); }
  const pedidoId = String(body?.pedido_id ?? "");
  const forcarNovo = body?.forcar_novo === true;
  const tituloId = body?.titulo_id != null ? String(body.titulo_id) : null;
  if (tituloId !== null && !/^[0-9a-f-]{36}$/i.test(tituloId)) return json({ ok: false, erro: "titulo_id inválido." }, 400);
  if (tituloId === null && !/^[0-9a-f-]{36}$/i.test(pedidoId)) return json({ ok: false, erro: "pedido_id inválido." }, 400);
  let parcelasEscolhidas: number | null = null;
  if (tituloId === null && body?.max_parcelas !== undefined && body?.max_parcelas !== null) {
    const n = Number(body.max_parcelas);
    if (!Number.isInteger(n) || n < 1 || n > 12) return json({ ok: false, erro: "max_parcelas deve ser inteiro entre 1 e 12." }, 400);
    parcelasEscolhidas = n;
  }

  const { data: cfg, error: eCfg } = await sb.from("safrapay_config").select("*").eq("id", 1).maybeSingle();
  if (eCfg) return json({ ok: false, erro: `Ler configuração Safrapay: ${eCfg.message}` }, 500);
  if (!cfg) return json({ ok: false, erro: "Configuração Safrapay ausente." }, 500);
  if (!cfg.ativo) return json({ ok: false, erro: "Integração Safrapay aguardando ativação (MerchantToken)." }, 409);
  const amb = cfg.ambiente === "prod" ? "prod" : "hml";
  const apiBase = String(cfg[`url_api_${amb}`] ?? "").replace(/\/+$/, "");
  const portal = String(cfg[`url_portal_${amb}`] ?? "").replace(/\/+$/, "");
  const segredo = cfg[`segredo_token_${amb}`];
  if (!apiBase || !portal || !segredo) return json({ ok: false, erro: `Configuração Safrapay incompleta para ${amb}.` }, 500);
  const merchantId = String(cfg[`merchant_id_${amb}`] ?? "").trim();

  // Link de um TÍTULO (renegociação por cartão ou PIX). Caminho próprio — o fluxo do pedido abaixo não muda.
  if (tituloId) {
    if (!slugsPermitidos.has("acao.cobranca_gerar_link")) return json({ ok: false, erro: "Sem permissão para gerar link de pagamento (acao.cobranca_gerar_link)" }, 403);
    return await gerarLinkTitulo({ sb, cfg, amb, apiBase, portal, segredo, merchantId, userId, tituloId, maxParcelas: body?.max_parcelas, forcarNovo });
  }

  const { data: pedido, error: eP } = await sb
    .from("pedidos")
    .select("id, id_externo, parceiro_id, valor_liquido, forma_solicitada, origem, estagio, cancelado_em, endereco_entrega, cliente_nome_snapshot, regras_pagamento_pedido(codigo)")
    .eq("id", pedidoId).maybeSingle();
  if (eP) return json({ ok: false, erro: `Ler pedido: ${eP.message}` }, 500);
  if (!pedido) return json({ ok: false, erro: "Pedido não encontrado." }, 404);
  const ehVD = pedido.origem === "venda_direta";
  slugOk = ehVD
    ? ["tela.venda_direta_novo", "tela.venda_direta_gestao"].find((slug) => slugsPermitidos.has(slug)) ?? null
    : slugsPermitidos.has("acao.cobranca_gerar_link") ? "acao.cobranca_gerar_link" : null;
  if (!slugOk) return json({ ok: false, erro: ehVD ? "Sem permissão para gerar link de pagamento da Venda Direta." : "Sem permissão para gerar link de pagamento (acao.cobranca_gerar_link)" }, 403);
  if (pedido.cancelado_em) return json({ ok: false, erro: "Pedido cancelado." }, 409);
  if (pedido.estagio !== "aguardando_pagamento") return json({ ok: false, erro: `Pedido não está aguardando pagamento (estágio ${pedido.estagio}).` }, 409);

  const { data: provs, error: ePv } = await sb
    .from("provisao_recebimento").select("id, status, pago_em, valor, numero_parcela, tipo_pagamento")
    .eq("pedido_id", pedidoId).eq("eh_portao", true).is("pago_em", null);
  if (ePv) return json({ ok: false, erro: `Ler provisão: ${ePv.message}` }, 500);
  const abertas = (provs ?? []).filter((p: any) => p.pago_em == null && !["pago", "cancelado", "cancelada"].includes(String(p.status)));
  const forma = String(pedido.forma_solicitada);
  if (ehVD && !["pix", "cartao", "cartao_credito"].includes(forma)) return json({ ok: false, erro: `Forma do pedido não aceita link (${forma}).` }, 409);
  // 13/11/2026 PIX-SAFRA-LINK: na Venda Direta o PIX comum é QR local (chave da Fetely); só a regra pix_safra gera link PIX no Safra.
  const regraPedido = String((pedido as any).regras_pagamento_pedido?.codigo ?? "");
  if (ehVD && forma === "pix" && regraPedido !== "pix_safra") {
    return json({ ok: false, erro: "PIX da Venda Direta é QR na chave da Fetely — para link Safrapay, troque o meio para PIX pelo Safra." }, 409);
  }
  let meioEscolhido = forma === "pix" ? "pix" : "cartao";
  if (!ehVD) {
    if (body?.meio != null && !["cartao", "pix"].includes(body.meio)) return json({ ok: false, erro: "meio deve ser cartao ou pix." }, 400);
    const tiposAbertos = ["cartao", "pix"].filter((tipo) => abertas.some((p: any) => p.tipo_pagamento === tipo));
    if (body?.meio == null && tiposAbertos.length > 1) return json({ ok: false, erro: "Pedido tem portão de cartão E de PIX abertos — informe o meio." }, 409);
    meioEscolhido = body?.meio ?? tiposAbertos[0] ?? "cartao";
  }
  const conjunto = ehVD ? abertas : abertas.filter((p: any) => p.tipo_pagamento === meioEscolhido)
    .sort((a: any, b: any) => Number(a.numero_parcela ?? 0) - Number(b.numero_parcela ?? 0));
  const prov = conjunto[0];
  if (!prov) return json({ ok: false, erro: ehVD ? "Pedido sem provisão de portão em aberto." : `Pedido sem linha de portão aberta para ${meioEscolhido}.` }, 409);
  const ehPix = meioEscolhido === "pix";
  if (ehPix && (cfg as any).pix_no_link !== true) return json({ ok: false, desligado: true, erro: "PIX por link desligado" }, 409);
  if (ehPix) parcelasEscolhidas = null;
  const valor = Math.round(conjunto.reduce((s: number, p: any) => s + Number(p.valor ?? 0), 0) * 100) / 100;
  if (ehVD && valor > Number(pedido.valor_liquido ?? 0) + 0.01) return json({ ok: false, erro: "Valor do portão maior que o pedido" }, 409);
  const amount = Math.round(valor * 100);
  if (!(amount > 0)) return json({ ok: false, erro: "Pedido sem valor a cobrar." }, 409);

  // Link vigente?
  const { data: vig, error: eV } = await sb
    .from("pagamento_link").select("*")
    .eq("pedido_id", pedidoId).in("status", ["criando", "aberto"]);
  if (eV) return json({ ok: false, erro: `Ler links: ${eV.message}` }, 500);
  const agora = Date.now();
  const cancelarNoSafra: { id: string; gateway_link_id: string; novoStatus: string; meio: string; pedido_id: string; url: string | null; titulo_id: string | null }[] = [];
  for (const l of vig ?? []) {
    // 17/11/2026 PED-2443: um meio nunca reaproveita nem encerra links do outro meio.
    const meioAnterior = l.meio === "pix" || l.meio === "pix_link" ? "pix" : "cartao";
    if (meioAnterior !== meioEscolhido) continue;
    const mesmoPortao = l.provisao_id != null && l.provisao_id === prov.id;
    const mesmoValor = Math.round(Number(l.valor ?? 0) * 100) === Math.round(valor * 100);
    const valido = l.status === "aberto" && l.expira_em && new Date(l.expira_em).getTime() > agora;
    if (valido && !forcarNovo && mesmoPortao && mesmoValor) {
      try { await registrarTrilhaSafra(sb, pedido, l, ehPix); }
      catch (e) { return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500); }
      return json({ ok: true, url: l.url, expira_em: l.expira_em, max_parcelas: l.max_parcelas, pagamento_link_id: l.id, reaproveitado: true });
    }
    if (l.status === "criando" && !forcarNovo && mesmoPortao && mesmoValor && new Date(l.criado_em).getTime() > agora - 2 * 60_000) {
      return json({ ok: false, erro: "Já há um link sendo criado para este pedido. Tente em instantes." }, 409);
    }
    const novoStatus = valido || l.status === "criando" || !mesmoPortao ? "cancelado" : "expirado";
    if (l.status === "aberto" && l.gateway_link_id) {
      cancelarNoSafra.push({ id: l.id, gateway_link_id: String(l.gateway_link_id), novoStatus, meio: String(l.meio ?? "cartao_link"), pedido_id: l.pedido_id, url: l.url, titulo_id: l.titulo_id });
      continue;
    }
    const { error } = await sb.from("pagamento_link").update({ status: novoStatus }).eq("id", l.id);
    if (error) return json({ ok: false, erro: `Encerrar link anterior: ${error.message}` }, 500);
    try { await substituirTrilhaSafra(sb, l); }
    catch (e) { return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500); }
  }

  const expira = new Date(agora + Number(cfg.validade_horas ?? 24) * 3600_000);
  let linha: { id: string } | null = null; // só existe depois de encerrar os links anteriores
  const falhar = async (erro: string, status = 502) => {
    if (linha) await sb.from("pagamento_link").update({ status: "erro", erro }).eq("id", linha.id);
    console.error("[safrapay-link] erro", { pedido_id: pedidoId, erro });
    return json(linha ? { ok: false, erro, pagamento_link_id: linha.id } : { ok: false, erro }, status);
  };

  try {
    const { data: merchantToken, error: eTok } = await sb.rpc("get_vault_secret", { p_name: segredo });
    if (eTok || !merchantToken) return await falhar(`MerchantToken indisponível (${segredo}).`, 500);

    const rAuth = await fetch(`${apiBase}/v2/merchant/auth`, {
      method: "POST", headers: { Authorization: String(merchantToken), "Content-Type": "application/json" },
    });
    const cAuth = await lerCorpo(rAuth);
    const accessToken = cAuth?.accessToken ?? cAuth?.data?.accessToken;
    if (!rAuth.ok || !accessToken) return await falhar(`Autenticação: ${msgApi(cAuth, rAuth.status)}`);
    const h = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };

    const avisos: string[] = [];
    const rT = await fetch(`${apiBase}/v2/paymentlink/paymentTypes`, { headers: h });
    const cT = await lerCorpo(rT);
    if (!rT.ok) return await falhar(`Consultar tipos de pagamento: ${msgApi(cT, rT.status)}`);
    // paymentTypes nunca devolve Pix (medido em produção e homologação): para PIX não se exige a lista.
    if (!ehPix && !temCredito(cT)) return await falhar("Tipo Credit não disponível para este estabelecimento");
    // O link nunca mistura meios: o meio pago é sempre o meio do pedido.
    const tipos = ehPix ? ["Pix"] : ["Credit"];

    // Cancelar no Safra o(s) link(s) anterior(es) antes de criar o novo — nunca dois links pagáveis.
    if (cancelarNoSafra.length) {
      if (!merchantId) return await falhar(`merchant_id_${amb} ausente em safrapay_config — não dá para cancelar o link anterior.`, 500);
      for (const ant of cancelarNoSafra) {
        // Links de paymentlink (cartao_link / pix_link) cancelam por smartcheckout; charge só para o PIX legado (meio "pix", 03/10).
        const rotaAnt = ant.meio === "pix" ? "charge" : "smartcheckout";
        const rD = await fetch(`${apiBase}/v2/${rotaAnt}/${encodeURIComponent(ant.gateway_link_id)}`, {
          method: "DELETE", headers: { Authorization: `Bearer ${accessToken}`, MerchantId: merchantId },
        });
        const cD = await lerCorpo(rD);
        let statusAnt = "cancelado";
        // 17/11/2026 PED-2443: PIX legado sem DELETE (405 na charge) expira sozinho.
        if (rotaAnt === "charge" && rD.status === 405) {
          statusAnt = ant.novoStatus;
          avisos.push(`Cobrança PIX anterior ${ant.gateway_link_id} não aceita cancelamento pela API — expira sozinha no Safra.`);
        } else if (!rD.ok) {
          if (!deleteToleravel(rD.status, cD)) {
            return await falhar(`Cancelar link anterior no Safra (${ant.gateway_link_id}): ${msgApi(cD, rD.status)}`);
          }
          statusAnt = ant.novoStatus;
          avisos.push(`Link anterior ${ant.gateway_link_id} já não estava ativo no Safra.`);
        }
        const { error } = await sb.from("pagamento_link").update({ status: statusAnt }).eq("id", ant.id);
        if (error) return await falhar(`Encerrar link anterior: ${error.message}`, 500);
        await substituirTrilhaSafra(sb, ant);
      }
    }

    // Padrão: abaixo do valor mínimo para parcelar → 1x; senão max_parcelas (limitado por parcela_min se > 0).
    const cfgMax = Math.max(1, Number(cfg.max_parcelas ?? 1));
    const minParcelar = Number(cfg.valor_minimo_parcelar_centavos ?? 0);
    const parcelaMin = Number(cfg.parcela_min_centavos ?? 0);
    let parcelasPadrao = ehVD ? (amount < minParcelar ? 1 : cfgMax) : conjunto.length;
    if (ehVD && parcelaMin > 0) parcelasPadrao = Math.min(parcelasPadrao, Math.floor(amount / parcelaMin));
    parcelasPadrao = Math.max(1, parcelasPadrao);
    if (ehPix) parcelasPadrao = 1;
    const maxParcelas = ehPix ? 1 : (parcelasEscolhidas ?? parcelasPadrao);

    const { data: linhaNova, error: eIns } = await sb.from("pagamento_link").insert({
      criado_por: userId, pedido_id: pedidoId, provisao_id: prov.id, gateway: "safrapay", ambiente: amb,
      valor, max_parcelas: maxParcelas, expira_em: expira.toISOString(), status: "criando", meio: ehPix ? "pix_link" : "cartao_link",
    }).select("id").single();
    if (eIns) return await falhar(`Registrar link: ${eIns.message}`, 409);
    linha = linhaNova;

    let parceiro: any = null;
    if (pedido.parceiro_id) {
      const { data: pc, error: ePc } = await sb.from("parceiros_comerciais")
        .select("razao_social, nome_fantasia, cpf, cnpj, email, telefone, cep, logradouro, numero, bairro, cidade, uf, endereco_complemento")
        .eq("id", pedido.parceiro_id).maybeSingle();
      if (ePc) return await falhar(`Ler cliente: ${ePc.message}`, 500);
      parceiro = pc;
    }
    const customer = montarCustomer(parceiro, pedido, avisos);
    // Safrapay recusa (HTTP 400 "Propriedade 'Email' está ausente") sem email do comprador.
    const emailCli = txt(parceiro?.email);
    if (!emailCli || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailCli)) return await falhar("Cliente sem email cadastrado", 422);

    const payloadBase: any = {
      amount,
      description: `Fetely · ${pedido.id_externo}`,
      orderCode: pedido.id_externo,
      expiration: expira.toISOString(),
      maxInstallmentNumber: maxParcelas,
      ...(customer ? { customer } : {}),
    };
    const criarLink = async (meios: string[]) => {
      const r = await fetch(`${apiBase}/v2/paymentlink`, {
        method: "POST", headers: h, body: JSON.stringify({ ...payloadBase, paymentSupportedTypes: meios }),
      });
      const c = await lerCorpo(r);
      const d = c?.data ?? c;
      return { r, c, d, linkId: d?.id ?? d?.paymentLinkId, rel: d?.smartCheckoutUrl };
    };
    const recusado = (t: any) => !t.r.ok || t.c?.success === false || !t.linkId || !t.rel;

    const tent = await criarLink(tipos);
    if (recusado(tent)) return await falhar(`Criar link: ${msgApi(tent.c, tent.r.status)}`);
    const { linkId, rel } = tent;

    // FAIL-LOUD: conferir os meios efetivos do link criado — o Safra pode trocar silenciosamente (VD-0011).
    const meioPedido = ehPix ? "Pix" : "Credit";
    const lerMeios = (sc: any): string[] | null => {
      const lista: any[] = Array.isArray(sc?.paymentSupportedTypes) ? sc.paymentSupportedTypes : [];
      if (!lista.length) return null;
      const nomes = lista
        .map((t: any) => String(typeof t === "string" ? t : (t?.name ?? t?.type ?? t?.value ?? t?.code ?? "")).trim())
        .filter(Boolean);
      return nomes.length ? nomes : null;
    };
    let meiosEfetivos = lerMeios(tent.d);
    if (!meiosEfetivos) {
      const rDet = await fetch(`${apiBase}/v2/smartcheckout/${encodeURIComponent(String(linkId))}/detail`, { headers: h });
      const cDet = await lerCorpo(rDet);
      const sc = cDet?.smartCheckout ?? cDet?.data?.smartCheckout ?? cDet?.data ?? cDet;
      meiosEfetivos = lerMeios(sc);
      if (!meiosEfetivos) return await falhar(`Conferir meios do link: ${msgApi(cDet, rDet.status)}`);
    }
    if (!meiosEfetivos.some((n) => n.toLowerCase() === meioPedido.toLowerCase())) {
      let notaCancel = "";
      if (merchantId) {
        const rC = await fetch(`${apiBase}/v2/smartcheckout/${encodeURIComponent(String(linkId))}`, {
          method: "DELETE", headers: { Authorization: `Bearer ${accessToken}`, MerchantId: merchantId },
        });
        if (!rC.ok) {
          const cC = await lerCorpo(rC);
          if (!deleteToleravel(rC.status, cC)) notaCancel = ` · falha ao cancelar o link no Safra: ${msgApi(cC, rC.status)}`;
        }
      } else {
        notaCancel = " · merchant_id ausente — o link não pôde ser cancelado no Safra";
      }
      return await falhar(`Safrapay não habilitou ${meioPedido} neste link (aceitou: ${meiosEfetivos.join(", ")})${notaCancel}`);
    }

    const urlFinal = /^https?:\/\//.test(String(rel)) ? String(rel) : `${portal}${String(rel).startsWith("/") ? "" : "/"}${rel}`;
    const expiraFinal = tent.d?.expiration ? new Date(tent.d.expiration).toISOString() : expira.toISOString();

    const { error: eUp } = await sb.from("pagamento_link").update({
      status: "aberto", gateway_link_id: String(linkId), url: urlFinal, expira_em: expiraFinal,
      max_parcelas: maxParcelas, erro: null,
      resposta_criacao: {
        id: linkId, smartCheckoutUrl: rel, expiration: tent.d?.expiration ?? null, status: tent.d?.status ?? null,
        paymentSupportedTypes: meiosEfetivos, meio_pedido: ehPix ? "pix" : "cartao", avisos,
      },
    }).eq("id", linha!.id);
    if (eUp) return json({ ok: false, erro: `Link criado na Safrapay mas não gravado: ${eUp.message}` }, 500);

    // Cartão e PIX B2B alimentam a cobrança pela mesma trilha; VD continua fora.
    // Se a trilha falhar, preservar o link aberto já criado para repará-lo no reaproveitamento.
    try { await registrarTrilhaSafra(sb, pedido, { url: urlFinal, criado_em: new Date().toISOString(), expira_em: expiraFinal }, ehPix); }
    catch (e) { return json({ ok: false, erro: e instanceof Error ? e.message : String(e), pagamento_link_id: linha?.id }, 500); }

    return json({ ok: true, url: urlFinal, expira_em: expiraFinal, max_parcelas: maxParcelas, parcelas_padrao: parcelasPadrao, meio: ehPix ? "pix" : "cartao", pagamento_link_id: linha!.id, avisos });
  } catch (e) {
    return await falhar(e instanceof Error ? e.message : String(e));
  }
});
