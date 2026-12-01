-- Isolated tables shaped for the actual payload and retry functions.
CREATE TABLE devolucao(id uuid,numero text,finalidade text,desfecho text,canal text,status text,parceiro_id uuid,pedido_id uuid,nf_original_id uuid,centro_nf_nova text,nf_dev_numero text,endereco_reenvio jsonb,nf_substituta_id uuid,nf_sub_status text,nf_sub_numero text,nf_sub_bling_id bigint,nf_sub_atualizado_em timestamptz,nf_sub_erro text,reenvio_status text,reenvio_erro text,reenvio_em timestamptz,chamado_id uuid,nf_dev_status text,reenvio_forcado_em timestamptz);
CREATE TABLE nfs_emitidas(id uuid,numero text,situacao text,anulada_por_devolucao_em timestamptz,emitente_cnpj text,raw jsonb,itens_json jsonb,valor_frete numeric,valor_nota numeric,chave_acesso text,tipo text,pedido_venda_id uuid,substituida_por_nf_id uuid,parceiro_id uuid,emitida_em timestamptz,created_at timestamptz);
CREATE TABLE pedidos(id uuid,id_externo text,canal text,natureza_operacao_id uuid,parceiro_id uuid);
CREATE TABLE parceiros_comerciais(id uuid,razao_social text,cpf text,cnpj text,tipo_pessoa text);
CREATE TABLE naturezas_operacao(id uuid,codigo text,nome text);
CREATE TABLE centro_distribuicao(id uuid,codigo text,cnpj_emitente text,loja_bling_id bigint);
CREATE TABLE naturezas_operacao_cd(natureza_operacao_id uuid,bling_natureza_id bigint,canal text,centro_codigo text);
CREATE TABLE sncf_produtos(sku text,ncm text,origem_fisc text);
CREATE TABLE titulo_a_receber(nf_id uuid,status text,numero_parcela int,data_vencimento_nf date,data_vencimento_original date,data_vencimento_atual date,valor_bruto numeric);
CREATE TABLE chamado(id uuid,status text,detalhe text);
CREATE TABLE pedido_eventos(pedido_id uuid,tipo_evento text,descricao text,metadata jsonb,automatico boolean,ator_tipo text,ator_origem text);
CREATE TABLE vw_devolucao(id uuid,qtd_declarada numeric,qtd_retornada numeric);
CREATE OR REPLACE FUNCTION public.fn_refaturar_dados_nf_substituta(p_devolucao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- CORRIGIR-NF-V2 (09/11/2026, decisão Flavio): payload da NF SUBSTITUTA de uma correção fiscal (finalidade 'refaturar').
-- O Bling não deixa gerar 2ª NF do mesmo pedido (nem com a 1ª cancelada/anulada) → o SNCF monta a NF de saída
-- direto (rascunho), e o Fiscal só valida e transmite. Espelha a NF original (loja/emitente, destinatário, itens,
-- valores, frete, transporte, parcelas); a NATUREZA vem do pedido no SNCF × canal × CD (naturezas_operacao_cd).
-- Fail-loud: sem natureza/loja/documento = recusa. Estoque é do SNCF (gatilho de substituição zera o saldo).
DECLARE d record; v_nf record; v_ped record; v_cli record; v_centro text; v_natureza bigint; v_loja bigint;
        v_itens jsonb; v_raw jsonb; v_canal_fiscal text; v_contato_id bigint; v_frete numeric; v_tr jsonb; v_parc jsonb; v_anul text; v_nat_orig bigint; v_cdn record; v_ret jsonb; v_end jsonb; v_soma numeric; v_base numeric; v_fator numeric; v_soma_final numeric;
BEGIN
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id;
  IF d.id IS NULL OR NOT public.fn_devolucao_usa_motor_substituta(d.id) THEN RAISE EXCEPTION 'Correção fiscal (refaturar) ou reenvio de devolução não encontrado.'; END IF;
  SELECT * INTO v_nf FROM nfs_emitidas WHERE id = d.nf_original_id;
  IF v_nf.id IS NULL THEN RAISE EXCEPTION 'Correção % sem NF original vinculada.', d.numero; END IF;
  IF NOT (v_nf.situacao = 'cancelada' OR v_nf.anulada_por_devolucao_em IS NOT NULL) THEN
    RAISE EXCEPTION 'A NF % ainda está viva: cancele no Bling ou autorize a NF de entrada antes de gerar a NF nova.', v_nf.numero;
  END IF;

  SELECT p.id, p.id_externo, upper(p.canal) AS canal, p.natureza_operacao_id, coalesce(n.codigo, 'venda') AS nat_codigo, coalesce(n.nome, 'Venda') AS nat_nome,
         pc.tipo_pessoa
    INTO v_ped FROM pedidos p LEFT JOIN naturezas_operacao n ON n.id = p.natureza_operacao_id
    LEFT JOIN parceiros_comerciais pc ON pc.id = p.parceiro_id WHERE p.id = d.pedido_id;
  IF v_ped.id IS NULL THEN RAISE EXCEPTION 'Correção % sem pedido.', d.numero; END IF;
  IF v_ped.canal NOT IN ('B2B','B2C') THEN RAISE EXCEPTION 'Pedido % com canal "%" — NF substituta só para B2B/B2C.', v_ped.id_externo, v_ped.canal; END IF;
  IF v_ped.canal = 'B2B' AND v_ped.natureza_operacao_id IS NULL THEN
    RAISE EXCEPTION 'Pedido % (B2B) sem natureza de operação — obrigatória para a NF nova.', v_ped.id_externo;
  END IF;
  -- CORRIGIR-NF-V2-B2B (09/11/2026): NATUREZA-PELO-DESTINATARIO, igual ao enviar-pedido-bling —
  -- canal fiscal B2C quando o pedido é B2C ou o cliente é PF; senão B2B.
  v_canal_fiscal := CASE WHEN v_ped.canal = 'B2C' OR v_ped.tipo_pessoa = 'PF' THEN 'B2C' ELSE 'B2B' END;

  -- Emitente = o mesmo estabelecimento da NF original (SC→SC, SP→SP).
  SELECT cd.codigo INTO v_centro FROM centro_distribuicao cd
   WHERE regexp_replace(coalesce(cd.cnpj_emitente,''),'\D','','g') = regexp_replace(coalesce(v_nf.emitente_cnpj,''),'\D','','g')
     AND coalesce(cd.cnpj_emitente,'') <> '' ORDER BY cd.codigo LIMIT 1;
  IF v_centro IS NULL THEN RAISE EXCEPTION 'NF original % sem estabelecimento emitente conhecido (centro_distribuicao.cnpj_emitente).', v_nf.numero; END IF;
  -- CORRIGIR-NF-CD (17/11/2026, decisão Flavio, caso PED-2370): CD escolhido na abertura manda no emitente da NF nova.
  IF d.centro_nf_nova IS NOT NULL THEN
    SELECT * INTO v_cdn FROM centro_distribuicao WHERE codigo = d.centro_nf_nova;
    IF v_cdn.id IS NULL OR coalesce(v_cdn.cnpj_emitente,'') = '' OR v_cdn.loja_bling_id IS NULL THEN
      RAISE EXCEPTION 'CD % escolhido para a NF nova sem CNPJ emitente ou loja Bling (centro_distribuicao).', d.centro_nf_nova; END IF;
    v_centro := v_cdn.codigo;
  END IF;

  SELECT ncd.bling_natureza_id INTO v_natureza
    FROM naturezas_operacao_cd ncd JOIN naturezas_operacao n ON n.id = ncd.natureza_operacao_id
   WHERE n.codigo = v_ped.nat_codigo AND ncd.canal = v_canal_fiscal AND ncd.centro_codigo = v_centro;
  IF v_natureza IS NULL THEN
    RAISE EXCEPTION 'Sem natureza Bling "%" para % · % (naturezas_operacao_cd). Nada gerado.', v_ped.nat_nome, v_canal_fiscal, v_centro;
  END IF;
  v_nat_orig := nullif(v_nf.raw->'naturezaOperacao'->>'id','')::bigint;

  -- No Bling o estabelecimento emitente segue a LOJA: mesma loja da NF original.
  v_loja := nullif(v_nf.raw->'loja'->>'id','')::bigint;
  IF v_loja IS NULL THEN RAISE EXCEPTION 'NF original % sem loja do Bling registrada.', v_nf.numero; END IF;
  -- CORRIGIR-NF-CD: trocou de CD → loja Bling do CD de destino (a da NF original é de outro estabelecimento).
  IF d.centro_nf_nova IS NOT NULL THEN v_loja := v_cdn.loja_bling_id; END IF;

  v_raw := v_nf.raw->'contato';
  v_contato_id := nullif(v_raw->>'id','')::bigint;
  IF d.parceiro_id IS NOT NULL THEN
    SELECT pc.razao_social AS nome, regexp_replace(coalesce(pc.cpf, pc.cnpj, ''),'\D','','g') doc, CASE WHEN pc.tipo_pessoa = 'PJ' THEN 'J' ELSE 'F' END tp
      INTO v_cli FROM parceiros_comerciais pc WHERE pc.id = d.parceiro_id;
  END IF;
  IF coalesce(v_cli.doc,'') = '' THEN
    SELECT v_raw->>'nome' AS nome, regexp_replace(coalesce(v_raw->>'numeroDocumento',''),'\D','','g') doc,
           CASE WHEN length(regexp_replace(coalesce(v_raw->>'numeroDocumento',''),'\D','','g')) = 14 THEN 'J' ELSE 'F' END tp INTO v_cli;
  END IF;
  IF coalesce(v_cli.doc,'') = '' THEN RAISE EXCEPTION 'Correção % sem CPF/CNPJ do destinatário.', d.numero; END IF;

  SELECT jsonb_agg(jsonb_build_object(
           'sku', e->>'codigo', 'descricao', e->>'descricao', 'unidade', coalesce(nullif(e->>'unidade',''),'UN'),
           'quantidade', (e->>'quantidade')::numeric, 'valor', (e->>'valor')::numeric,
           'ncm', coalesce(nullif(e->>'classificacaoFiscal',''), nullif(e->>'ncm',''), (SELECT s.ncm FROM sncf_produtos s WHERE s.sku = e->>'codigo')),
           'origem', coalesce(nullif(e->>'origem','')::int, (SELECT nullif(btrim(s.origem_fisc),'')::int FROM sncf_produtos s WHERE s.sku = e->>'codigo'))) ORDER BY ord)
    INTO v_itens FROM jsonb_array_elements(coalesce(v_nf.itens_json,'[]'::jsonb)) WITH ORDINALITY AS t(e, ord);
  IF coalesce(jsonb_array_length(v_itens),0) = 0 THEN RAISE EXCEPTION 'NF original % sem itens no SNCF.', v_nf.numero; END IF;
  -- ORIGEM-DO-CADASTRO (19/11/2026, decisão Flavio): origem fiscal vem do cadastro (sncf_produtos.origem_fisc), nunca de padrão fixo.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_itens) i WHERE i->'origem' IS NULL OR jsonb_typeof(i->'origem') = 'null') THEN
    RAISE EXCEPTION 'Sem origem fiscal no cadastro para: %. Nada gerado.',
      (SELECT string_agg(i->>'sku', ', ') FROM jsonb_array_elements(v_itens) i WHERE i->'origem' IS NULL OR jsonb_typeof(i->'origem') = 'null');
  END IF;

  v_frete := coalesce(v_nf.valor_frete, nullif(v_nf.raw->>'_valorFrete','')::numeric, 0);
  v_tr := jsonb_strip_nulls(jsonb_build_object(
            'fretePorConta', coalesce(nullif(v_nf.raw->'_transporteRaw'->>'fretePorConta','')::int, 0),
            'transportador', CASE WHEN coalesce(v_nf.raw->'_transporteRaw'->'transportador'->>'nome','') <> ''
                                  THEN jsonb_build_object('nome', v_nf.raw->'_transporteRaw'->'transportador'->>'nome',
                                                          'numeroDocumento', v_nf.raw->'_transporteRaw'->'transportador'->>'numeroDocumento') END,
            'etiqueta', CASE WHEN coalesce(v_nf.raw->'_transporteRaw'->'etiqueta'->>'cep','') <> '' THEN v_nf.raw->'_transporteRaw'->'etiqueta' END));
  -- CORRIGIR-NF-DESCONTO (19/11/2026, decisão Flavio, caso VD-0094): NF original com desconto no cabeçalho
  -- (itens a preço cheio) → a NF nova RATEIA o desconto no preço unitário (regra Fetely, igual B2B):
  -- itens somam valor_nota − frete; resíduo de centavos no último item. Só age quando itens+frete > valor_nota.
  v_soma := (SELECT round(sum((i->>'quantidade')::numeric * (i->>'valor')::numeric), 2) FROM jsonb_array_elements(v_itens) i);
  v_base := round(coalesce(v_nf.valor_nota, 0) - v_frete, 2);
  IF v_nf.valor_nota IS NOT NULL AND v_soma - v_base > 0.02 THEN
    IF v_base <= 0 OR v_soma <= 0 THEN
      RAISE EXCEPTION 'NF original % com valor (R$ %) incompatível com itens (R$ %) e frete (R$ %). Nada gerado.', v_nf.numero, v_nf.valor_nota, v_soma, v_frete;
    END IF;
    v_fator := v_base / v_soma;
    WITH l AS (SELECT i, ord, (i->>'quantidade')::numeric q,
                      round((i->>'quantidade')::numeric * (i->>'valor')::numeric * v_fator, 2) lin,
                      count(*) OVER () n
                 FROM jsonb_array_elements(v_itens) WITH ORDINALITY AS t(i, ord)),
         r AS (SELECT v_base - sum(lin) res FROM l)
    SELECT jsonb_agg(l.i || jsonb_build_object('valor', round((l.lin + CASE WHEN l.ord = l.n THEN r.res ELSE 0 END) / l.q, 4)) ORDER BY l.ord)
      INTO v_itens FROM l, r;
    v_soma_final := (SELECT round(sum(round((i->>'quantidade')::numeric * (i->>'valor')::numeric, 2)), 2) FROM jsonb_array_elements(v_itens) i);
    IF abs(v_soma_final - v_base) > 0.02 THEN
      RAISE EXCEPTION 'Rateio do desconto da NF % não fecha: itens R$ % × base R$ %. Nada gerado.', v_nf.numero, v_soma_final, v_base;
    END IF;
  END IF;

  -- CORRIGIR-NF-V2-B2B: financeiro é do SNCF → parcelas dos títulos da NF original (vencimento da NF e valor bruto);
  -- forma de pagamento Bling herdada da duplicata de mesma ordem. Sem título: espelho das duplicatas da NF original.
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'data', to_char(coalesce(t.data_vencimento_nf, t.data_vencimento_original, t.data_vencimento_atual), 'YYYY-MM-DD'),
           'valor', round(t.valor_bruto, 2),
           'formaPagamento', CASE WHEN v_nf.raw->'_duplicatas'->((t.ord - 1)::int)->'formaPagamento'->>'id' IS NOT NULL
                                  THEN jsonb_build_object('id', (v_nf.raw->'_duplicatas'->((t.ord - 1)::int)->'formaPagamento'->>'id')::bigint) END))
           ORDER BY t.ord) INTO v_parc
    FROM (SELECT tr.*, row_number() OVER (ORDER BY tr.numero_parcela, coalesce(tr.data_vencimento_nf, tr.data_vencimento_original)) AS ord
            FROM titulo_a_receber tr WHERE tr.nf_id = v_nf.id AND tr.status <> 'cancelado') t;
  IF v_parc IS NULL THEN
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('data', p->>'data', 'valor', (p->>'valor')::numeric,
             'formaPagamento', CASE WHEN p->'formaPagamento'->>'id' IS NOT NULL THEN jsonb_build_object('id', (p->'formaPagamento'->>'id')::bigint) END,
             'observacoes', nullif(p->>'observacoes','')))) INTO v_parc
      FROM jsonb_array_elements(coalesce(v_nf.raw->'_duplicatas','[]'::jsonb)) p;
  END IF;

  v_anul := CASE WHEN v_nf.situacao = 'cancelada' THEN 'cancelada'
                 ELSE 'anulada pela NF de entrada ' || coalesce(d.nf_dev_numero, '?') END;

  v_ret := jsonb_build_object(
    'devolucao_numero', d.numero, 'pedido_id', v_ped.id, 'pedido_ref', v_ped.id_externo, 'canal', v_ped.canal, 'canal_fiscal', v_canal_fiscal, 'centro', v_centro,
    'loja_bling_id', v_loja, 'natureza_bling_id', v_natureza, 'natureza_nome', v_ped.nat_nome,
    'natureza_original_bling_id', v_nat_orig, 'mesma_natureza_original', (v_nat_orig = v_natureza),
    'nf_origem_numero', v_nf.numero, 'nf_origem_chave', v_nf.chave_acesso,
    'destinatario', jsonb_build_object('nome', v_cli.nome, 'numeroDocumento', v_cli.doc, 'tipoPessoa', v_cli.tp)
                    || CASE WHEN v_contato_id IS NOT NULL THEN jsonb_build_object('id', v_contato_id) ELSE '{}'::jsonb END,
    'itens', v_itens, 'valor_frete', v_frete, 'transporte', v_tr, 'parcelas', coalesce(v_parc, '[]'::jsonb),
    'observacoes', format('NF emitida em substituição à NF %s (%s). Correção %s · pedido %s.', v_nf.numero, v_anul, d.numero, v_ped.id_externo),
    'valor', (SELECT round(sum((i->>'quantidade')::numeric * (i->>'valor')::numeric), 2) FROM jsonb_array_elements(v_itens) i) + v_frete,
    'valor_nf_original', v_nf.valor_nota);
  -- REENVIO-B2C (01/12/2026): reenvio da devolução usa o endereço novo no destinatário e na etiqueta,
  -- nunca o da NF original nem o do contato Bling antigo (sem id de contato).
  IF d.finalidade = 'devolucao' AND d.desfecho = 'reenvio' THEN
    v_end := d.endereco_reenvio;
    IF v_end IS NULL THEN RAISE EXCEPTION 'Reenvio % sem endereço de reenvio. Nada gerado.', d.numero; END IF;
    v_ret := v_ret
      || jsonb_build_object('destinatario', jsonb_build_object('nome', v_cli.nome, 'numeroDocumento', v_cli.doc, 'tipoPessoa', v_cli.tp,
           'endereco', jsonb_strip_nulls(jsonb_build_object('endereco', v_end->>'logradouro', 'numero', v_end->>'numero', 'complemento', nullif(v_end->>'complemento',''),
             'bairro', v_end->>'bairro', 'cep', v_end->>'cep', 'municipio', v_end->>'cidade', 'uf', v_end->>'uf'))))
      || jsonb_build_object('transporte', (v_tr - 'etiqueta') || jsonb_build_object('etiqueta', jsonb_strip_nulls(jsonb_build_object(
           'nome', v_cli.nome, 'endereco', v_end->>'logradouro', 'numero', v_end->>'numero', 'complemento', nullif(v_end->>'complemento',''),
           'bairro', v_end->>'bairro', 'municipio', v_end->>'cidade', 'uf', v_end->>'uf', 'cep', v_end->>'cep'))))
      || jsonb_build_object('observacoes', format('NF emitida para reenvio da mercadoria devolvida pela NF %s (%s) · pedido %s', coalesce(d.nf_dev_numero,'?'), d.numero, v_ped.id_externo),
                            'finalidade', 'reenvio');
  END IF;
  RETURN v_ret;
END $function$;
CREATE OR REPLACE FUNCTION public.fn_refaturar_nf_sub_registrar(p_devolucao_id uuid, p_status text, p_bling_id bigint DEFAULT NULL::bigint, p_numero text DEFAULT NULL::text, p_erro text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- CORRIGIR-NF-V2 (09/11/2026): estado da NF substituta gerada pelo edge refaturar-gerar-nf-substituta.
-- 'gerando' é o portão: só correção aberta, NF original morta e sem rascunho vivo (gerando >10 min conta como travado).
DECLARE d record; o record;
BEGIN
  IF p_status NOT IN ('gerando','rascunho','erro') THEN RAISE EXCEPTION 'status inválido %', p_status; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL OR NOT public.fn_devolucao_usa_motor_substituta(d.id) THEN RAISE EXCEPTION 'Correção fiscal (refaturar) ou reenvio de devolução não encontrado.'; END IF;

  IF p_status = 'gerando' THEN
    IF d.status IN ('encerrada','cancelada') OR d.nf_substituta_id IS NOT NULL THEN
      RAISE EXCEPTION 'Correção % já encerrada — NF nova não é mais necessária.', d.numero;
    END IF;
    SELECT * INTO o FROM nfs_emitidas WHERE id = d.nf_original_id;
    IF NOT (o.situacao = 'cancelada' OR o.anulada_por_devolucao_em IS NOT NULL) THEN
      RAISE EXCEPTION 'A NF % ainda está viva: cancele no Bling ou autorize a NF de entrada antes de gerar a NF nova.', o.numero;
    END IF;
    -- REENVIO-B2C: portões próprios (endereço, NF de devolução autorizada, retorno conferido ou forçado por admin).
    IF d.finalidade = 'devolucao' THEN PERFORM public.fn_devolucao_reenvio_exigir_pronta(d.id); END IF;
    IF EXISTS (SELECT 1 FROM public.fn_refaturar_substituta_candidata(d.id)) THEN
      RAISE EXCEPTION 'A NF % parece já ser a substituta (emitida por fora, mesmo destinatário e valor) — confirme o vínculo em vez de gerar outra.',
        (SELECT c.numero FROM public.fn_refaturar_substituta_candidata(d.id) c);
    END IF;
    IF d.nf_sub_status IN ('rascunho','autorizada')
       OR (d.nf_sub_status = 'gerando' AND d.nf_sub_atualizado_em > now() - interval '10 minutes') THEN
      RAISE EXCEPTION 'NF nova já % (Bling %) — não gerar de novo.', d.nf_sub_status, coalesce(d.nf_sub_numero, d.nf_sub_bling_id::text, '?');
    END IF;
  END IF;

  UPDATE devolucao SET nf_sub_status = p_status,
         nf_sub_bling_id = coalesce(p_bling_id, nf_sub_bling_id),
         nf_sub_numero = coalesce(p_numero, nf_sub_numero),
         nf_sub_erro = CASE WHEN p_status = 'erro' THEN left(coalesce(p_erro,'erro sem mensagem'), 1000) END,
         nf_sub_atualizado_em = now(),
         reenvio_status = CASE WHEN p_status = 'erro' THEN 'erro' WHEN p_status = 'rascunho' AND d.finalidade = 'refaturar' THEN 'enviado' WHEN p_status = 'rascunho' THEN NULL ELSE reenvio_status END,
         reenvio_erro = CASE WHEN p_status = 'erro' THEN left(coalesce(p_erro,'erro sem mensagem'), 1000) WHEN p_status = 'rascunho' THEN NULL ELSE reenvio_erro END,
         reenvio_em = CASE WHEN p_status IN ('rascunho','erro') THEN now() ELSE reenvio_em END
   WHERE id = d.id;

  IF p_status = 'rascunho' THEN
    UPDATE chamado SET detalhe = detalhe || E'\n\n' || format('[%s] NF nova gerada pelo SNCF em RASCUNHO no Bling (nº %s). Validar e transmitir à SEFAZ — o SNCF vincula ao pedido sozinho.',
                 to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI'), coalesce(p_numero, p_bling_id::text, '?'))
     WHERE id = d.chamado_id AND status NOT IN ('resolvido','fechado','cancelado');
  END IF;
  IF p_status IN ('rascunho','erro') THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (d.pedido_id, CASE WHEN p_status = 'erro' THEN 'erro_automacao' ELSE 'devolucao' END,
            d.numero || CASE WHEN p_status = 'erro' THEN ' · falha ao gerar a NF nova no Bling: ' || coalesce(p_erro,'?')
                             ELSE ' · NF nova gerada em rascunho no Bling (nº ' || coalesce(p_numero, p_bling_id::text, '?') || ') — aguardando o Fiscal transmitir.' END,
            jsonb_build_object('devolucao_id', d.id, 'finalidade', CASE WHEN d.finalidade = 'devolucao' THEN 'reenvio' ELSE 'refaturar' END, 'nf_sub_bling_id', p_bling_id, 'nf_sub_numero', p_numero),
            true, 'sistema', 'fn_refaturar_nf_sub_registrar');
  END IF;
  RETURN jsonb_build_object('ok', true, 'devolucao', d.numero, 'nf_sub_status', p_status);
END $function$;
CREATE FUNCTION fn_devolucao_usa_motor_substituta(p_devolucao_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM devolucao d WHERE d.id=p_devolucao_id AND (d.finalidade='refaturar' OR (d.finalidade='devolucao' AND d.desfecho='reenvio' AND d.canal='b2c')))
$$;
CREATE FUNCTION fn_devolucao_reenvio_exigir_pronta(p_devolucao_id uuid) RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE d record; v record;
BEGIN
 SELECT * INTO d FROM devolucao WHERE id=p_devolucao_id;
 IF d.id IS NULL OR d.finalidade <> 'devolucao' OR d.desfecho <> 'reenvio' THEN RAISE EXCEPTION 'Devolução sem desfecho reenvio.'; END IF;
 IF d.canal <> 'b2c' THEN RAISE EXCEPTION 'NF de reenvio só para devolução B2C.'; END IF;
 IF d.pedido_id IS NULL THEN RAISE EXCEPTION 'Devolução % sem pedido vinculado.',d.numero; END IF;
 IF d.nf_dev_status IS DISTINCT FROM 'autorizada' THEN RAISE EXCEPTION 'NF de devolução de % ainda não autorizada.',d.numero; END IF;
 IF d.endereco_reenvio IS NULL THEN RAISE EXCEPTION 'Informe o endereço de reenvio antes de gerar a NF.'; END IF;
 SELECT qtd_declarada,qtd_retornada INTO v FROM vw_devolucao WHERE id=d.id;
 IF d.reenvio_forcado_em IS NULL AND (coalesce(v.qtd_declarada,0)=0 OR coalesce(v.qtd_retornada,0)<>v.qtd_declarada) THEN
 RAISE EXCEPTION 'Retorno físico não conferido (% de % unidades). Confira a devolução ou peça a um admin para forçar.',coalesce(v.qtd_retornada,0),coalesce(v.qtd_declarada,0);
 END IF;
END $$;
CREATE FUNCTION fn_refaturar_substituta_candidata(p_devolucao_id uuid) RETURNS TABLE(nf_id uuid,numero text) LANGUAGE sql STABLE AS $$
 SELECT n.id,n.numero FROM devolucao d JOIN nfs_emitidas o ON o.id=d.nf_original_id
 LEFT JOIN centro_distribuicao cdn ON cdn.codigo=d.centro_nf_nova
 JOIN nfs_emitidas n ON n.id<>o.id AND n.tipo='saida' AND n.situacao='autorizada' AND coalesce(n.chave_acesso,'')<>''
 AND n.pedido_venda_id IS NULL AND n.substituida_por_nf_id IS NULL AND n.anulada_por_devolucao_em IS NULL
 AND regexp_replace(coalesce(n.emitente_cnpj,''),'\D','','g')=regexp_replace(coalesce(cdn.cnpj_emitente,o.emitente_cnpj,''),'\D','','g')
 AND (n.parceiro_id=o.parceiro_id OR regexp_replace(coalesce(n.raw->'contato'->>'numeroDocumento',''),'\D','','g')=regexp_replace(coalesce(o.raw->'contato'->>'numeroDocumento',''),'\D','','g'))
 AND abs(coalesce(n.valor_nota,0)-coalesce(o.valor_nota,0))<=0.02
 AND coalesce(n.emitida_em,n.created_at)>coalesce(o.emitida_em,o.created_at)
 WHERE d.id=p_devolucao_id AND n.id NOT IN (SELECT x.nf_substituta_id FROM devolucao x WHERE x.nf_substituta_id IS NOT NULL)
 ORDER BY coalesce(n.emitida_em,n.created_at) LIMIT 1
$$;
