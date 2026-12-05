SET LOCAL lock_timeout = '3s';

-- VD-SHOWROOM-BALCAO (05/12/2026, Flavio): balcao por tipo de CD, natureza por tipo (dimensao).
CREATE TABLE public.vd_modo_centro_tipo (
  modo text NOT NULL REFERENCES public.vd_modo_modal(modo),
  centro_tipo text NOT NULL,
  natureza_codigo text NOT NULL,
  observacao text,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (modo, centro_tipo)
);
GRANT SELECT ON public.vd_modo_centro_tipo TO authenticated;
GRANT ALL ON public.vd_modo_centro_tipo TO service_role;
ALTER TABLE public.vd_modo_centro_tipo ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.vd_modo_centro_tipo FOR SELECT TO authenticated USING (true);
COMMENT ON TABLE public.vd_modo_centro_tipo IS 'Modo de entrega VD que so vale em certos tipos de CD, com a natureza de cada tipo. pagamento_declarado/exige_email seguem por modo em vd_modo_modal.';

-- Natureza do Show Room: mesma venda B2C do Site SP (Bling "Venda de mercadoria - B2C - SP"), sem expedicao.
INSERT INTO public.naturezas_operacao
SELECT (jsonb_populate_record(NULL::public.naturezas_operacao, to_jsonb(n) || jsonb_build_object(
  'id', gen_random_uuid(), 'codigo', 'venda_imediata',
  'nome', 'Venda imediata no estabelecimento (cliente leva na hora)',
  'exige_expedicao', false, 'created_at', now(), 'updated_at', now()))).*
FROM public.naturezas_operacao n WHERE n.codigo = 'venda';

INSERT INTO public.naturezas_operacao_cd (canal, centro_codigo, natureza_operacao_id, bling_natureza_id, bling_natureza_nome, observacao)
SELECT x.canal, 'FET-SP-SR', (SELECT id FROM public.naturezas_operacao WHERE codigo = 'venda_imediata'), x.bling_natureza_id, x.bling_natureza_nome,
       'VD-SHOWROOM-BALCAO 05/12/2026 (Flavio): Show Room balcao = mesma natureza Bling da venda B2C do Site SP.'
  FROM public.naturezas_operacao_cd x
 WHERE x.canal = 'B2C' AND x.centro_codigo = 'SITE-SP' AND x.natureza_operacao_id = (SELECT id FROM public.naturezas_operacao WHERE codigo = 'venda');

INSERT INTO public.vd_modo_centro_tipo (modo, centro_tipo, natureza_codigo, observacao) VALUES
  ('balcao', 'evento', 'venda_fora_estabelecimento', 'Venda em evento, CFOP 5.104 (12/11/2026).'),
  ('balcao', 'showroom', 'venda_imediata', 'VD-SHOWROOM-BALCAO 05/12/2026: Show Room, cliente leva na hora; venda B2C do estabelecimento SP.');

COMMENT ON COLUMN public.vd_modo_modal.centro_tipo_exigido IS 'DEPRECATED: substituido por vd_modo_centro_tipo (VD-SHOWROOM-BALCAO 05/12/2026).';
COMMENT ON COLUMN public.vd_modo_modal.natureza_codigo IS 'DEPRECATED: substituido por vd_modo_centro_tipo.natureza_codigo (VD-SHOWROOM-BALCAO 05/12/2026).';

UPDATE public.centro_canal SET habilitado = true, atualizado_em = now(),
       observacao = 'VD-SHOWROOM-BALCAO 05/12/2026 (Flavio): Show Room volta a vender só na Venda B2C do FOP, modo balcão (cliente leva na hora). B2B e B2C Shopify continuam desligados.'
 WHERE centro_codigo = 'FET-SP-SR' AND canal = 'VD';

CREATE OR REPLACE FUNCTION public.fn_balcao_cds()
 RETURNS TABLE(codigo text, rotulo text, padrao boolean, balcao boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- BALCAO-POR-CD (25/10/2026): CDs que atendem venda direta (centro_canal VD), para o seletor do FOP.
  -- 13/11/2026: + balcao = o tipo do CD exige um modo (ex.: Evento -> so balcao).
  -- 19/11/2026 VD-ESCOLHER-CD: armazem de terceiro (XPM SC) NAO aparece no FOP — o CD de saida e decisao da operacao (SNCF).
  -- 05/12/2026 VD-SHOWROOM-BALCAO: balcao vem de vd_modo_centro_tipo (Evento e Show Room).
  select c.codigo, coalesce(c.rotulo_curto, c.nome), (c.codigo = 'SITE-SP'),
         exists (select 1 from vd_modo_centro_tipo t where t.centro_tipo = c.tipo and t.modo = 'balcao')
    from centro_canal cc join centro_distribuicao c on c.codigo = cc.centro_codigo and c.ativo
   where cc.canal = 'VD' and cc.habilitado and not (c.tipo = 'armazem' and c.poder_de_terceiro)
   order by c.ordem;
$function$;

-- Edicoes cirurgicas sobre a definicao viva (cada trecho precisa existir; senao a migration aborta).
DO $mig$
DECLARE d text; n text; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.fn_vd_calcular_nucleo(jsonb,jsonb,jsonb)', 1,
     $a$  SELECT m.sem_despacho, v.centro_tipo_exigido INTO v_sem_frete, v_tipo_exigido$a$,
     $b$  -- VD-SHOWROOM-BALCAO (05/12/2026): tipos de CD do modo vem de vd_modo_centro_tipo (nao mais centro_tipo_exigido).
  SELECT m.sem_despacho, (SELECT string_agg(t.centro_tipo, ', ' ORDER BY t.centro_tipo) FROM vd_modo_centro_tipo t WHERE t.modo = v.modo) INTO v_sem_frete, v_tipo_exigido$b$),
    ('public.fn_vd_calcular_nucleo(jsonb,jsonb,jsonb)', 2,
     $a$  IF v_tipo_exigido IS NOT NULL AND v_centro_tipo IS DISTINCT FROM v_tipo_exigido THEN$a$,
     $b$  -- BALCAO-POR-TIPO-DE-CD (VD-SHOWROOM-BALCAO 05/12/2026): Evento e Show Room so aceitam balcao; balcao so nesses tipos.
  IF v_tipo_exigido IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vd_modo_centro_tipo t WHERE t.modo = v_modo AND t.centro_tipo = v_centro_tipo) THEN$b$),
    ('public.fn_vd_calcular_nucleo(jsonb,jsonb,jsonb)', 3,
     $a$INTO v_modos_cd FROM vd_modo_modal WHERE centro_tipo_exigido = v_centro_tipo;$a$,
     $b$INTO v_modos_cd FROM vd_modo_centro_tipo WHERE centro_tipo = v_centro_tipo;$b$),
    ('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date)', 1,
     $a$v_instrucao text; v_observacao text;$a$,
     $b$v_instrucao text; v_observacao text; v_nat_modo text;$b$),
    ('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date)', 2,
     $a$  IF v_cfg.natureza_codigo IS NOT NULL THEN$a$,
     $b$  -- VD-SHOWROOM-BALCAO (05/12/2026): natureza do modo por tipo de CD (vd_modo_centro_tipo):
  --   Evento -> venda_fora_estabelecimento (5.104); Show Room -> venda_imediata (natureza Bling da venda B2C do Site SP).
  SELECT t.natureza_codigo INTO v_nat_modo FROM vd_modo_centro_tipo t JOIN centro_distribuicao c ON c.tipo = t.centro_tipo
   WHERE t.modo = v_cfg.modo AND c.codigo = upper(coalesce(nullif(btrim(p_entrega->>'centro_codigo'),''), 'SITE-SP'));
  IF v_nat_modo IS NOT NULL THEN$b$),
    ('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date)', 3,
     $a$WHERE codigo = v_cfg.natureza_codigo AND ativo;$a$,
     $b$WHERE codigo = v_nat_modo AND ativo;$b$),
    ('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date)', 4,
     $a$inexistente ou inativa.', v_cfg.natureza_codigo;$a$,
     $b$inexistente ou inativa.', v_nat_modo;$b$),
    ('public.fn_vd_declarar_pagamento_balcao(uuid,text)', 1,
     $a$'Balcão (evento): NSU informado pelo vendedor'$a$, $b$'Venda imediata: NSU informado pelo vendedor'$b$),
    ('public.fn_vd_declarar_pagamento_balcao(uuid,text)', 2,
     $a$'Balcão (evento): PIX declarado pago pelo vendedor'$a$, $b$'Venda imediata: PIX declarado pago pelo vendedor'$b$),
    ('public.fn_trg_vd_enfileira_descida()', 1,
     $a$'Pago SEM SALDO no Site SP para '$a$,
     $b$'Pago SEM SALDO no ' || coalesce((SELECT rotulo_curto FROM centro_distribuicao WHERE id = NEW.origem_centro_id), 'CD') || ' para '$b$)
  ) AS x(fn, ordem, de, para) ORDER BY fn, ordem
  LOOP
    d := pg_get_functiondef(r.fn::regprocedure);
    IF position(r.de IN d) = 0 THEN RAISE EXCEPTION 'patch % #% nao encontrado', r.fn, r.ordem; END IF;
    n := replace(d, r.de, r.para);
    EXECUTE n;
  END LOOP;
END $mig$;

CREATE OR REPLACE FUNCTION public.fn_trg_nf_venda_direta_liga_pedido()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- VENDA DIRETA SP: NF da matriz com numero_pedido_loja = VD-NNNN liga ao pedido existente, leva a
-- pre_separacao e marca roteado_mesa_sp (mesmo fluxo da Mesa SP do Shopify).
-- 04/10/2026 NF-JA-LIGADA-TAMBEM-ROTEIA: o rascunho chega PENDENTE e ja fica ligado ao pedido; quando vira
-- autorizada, o gatilho saia cedo (pedido_venda_id preenchido) e o pedido nunca ia para a Mesa (VD-0010).
-- Agora usa a ligacao existente; roteia e registra o evento uma unica vez (so quando o estagio muda).
-- 17/11/2026 VD-SAI-DE-SC (caso VD-0094): NF-E-VERDADE tambem na VD. O CNPJ emitente decide a esteira:
-- filial SC (XPM-SC) -> fila XPM (xpm_pedido_fila_b2c, sem roteado_mesa_sp); matriz -> Mesa SP (inalterado).
-- 05/12/2026 VD-SHOWROOM-BALCAO: natureza sem expedicao (balcao: Evento e Show Room, cliente leva na hora)
-- nunca vai para a Mesa SP — quem encerra o pedido e fn_trg_nf_emitida_avanca_pedido (entregue, sem expedicao).
DECLARE v_ped record; v_idext text; v_cd text;
BEGIN
  IF NEW.tipo <> 'saida' OR coalesce(NEW.situacao,'') <> 'autorizada' THEN RETURN NEW; END IF;
  IF NEW.pedido_venda_id IS NOT NULL THEN
    SELECT id, estagio, origem INTO v_ped FROM pedidos WHERE id = NEW.pedido_venda_id AND cancelado_em IS NULL FOR UPDATE;
    IF v_ped.id IS NULL OR v_ped.origem <> 'venda_direta' THEN RETURN NEW; END IF;
  ELSE
    IF coalesce(NEW.numero_pedido_loja,'') !~* '^VD-[0-9]+' THEN RETURN NEW; END IF;
    v_idext := upper(substring(NEW.numero_pedido_loja from '(?i)^(VD-[0-9]+)'));
    SELECT id, estagio, origem INTO v_ped FROM pedidos WHERE id_externo = v_idext AND origem = 'venda_direta' AND cancelado_em IS NULL FOR UPDATE;
    IF v_ped.id IS NULL THEN RETURN NEW; END IF;
    UPDATE nfs_emitidas SET pedido_venda_id = v_ped.id WHERE id = NEW.id AND pedido_venda_id IS NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM pedidos p JOIN naturezas_operacao n ON n.id = p.natureza_operacao_id
              WHERE p.id = v_ped.id AND n.exige_expedicao = false) THEN
    RETURN NEW;
  END IF;

  SELECT cd.codigo INTO v_cd FROM centro_distribuicao cd
   WHERE cd.cnpj_emitente IS NOT NULL
     AND regexp_replace(cd.cnpj_emitente,'\D','','g') = regexp_replace(coalesce(NEW.emitente_cnpj,''),'\D','','g')
   LIMIT 1;

  IF v_cd = 'XPM-SC' THEN
    -- VD-SAI-DE-SC regua B2B (17/11/2026): pedido ja separado/conferido na XPM (tem expedicao) -> NF so fatura;
    -- a NF segue para a XPM por fn_trg_nf_enfileira_xpm (pedido_venda_id + xpm_expedicao_codigo). Sem segunda expedicao.
    IF EXISTS (SELECT 1 FROM pedidos WHERE id = v_ped.id AND xpm_expedicao_codigo IS NOT NULL) THEN
      IF v_ped.estagio = 'pre_faturamento' THEN
        UPDATE pedidos SET estagio = 'faturado', nf_numero = NEW.numero, nf_data = NEW.data_emissao,
               faturado_em = coalesce(faturado_em, now())
         WHERE id = v_ped.id;
        INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
        VALUES (v_ped.id, 'faturado', v_ped.estagio, 'faturado',
                format('NF %s emitida pela FILIAL SC: venda direta faturada, aguardando embarque na XPM.', coalesce(NEW.numero,'?')),
                jsonb_build_object('centro','XPM-SC','emitente_cnpj',NEW.emitente_cnpj,'nf_id',NEW.id), true, 'sistema', 'fn_trg_nf_venda_direta_liga_pedido');
      END IF;
      RETURN NEW;
    END IF;
    IF v_ped.estagio IN ('pre_faturamento','faturado') THEN
      UPDATE pedidos SET estagio = 'pre_separacao', nf_numero = NEW.numero, nf_data = NEW.data_emissao,
             faturado_em = coalesce(faturado_em, now())
       WHERE id = v_ped.id;
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
      VALUES (v_ped.id, 'faturado', v_ped.estagio, 'pre_separacao',
              format('NF %s emitida pela FILIAL SC: venda direta na fila da XPM.', coalesce(NEW.numero,'?')),
              jsonb_build_object('centro','XPM-SC','emitente_cnpj',NEW.emitente_cnpj,'nf_id',NEW.id), true, 'sistema', 'fn_trg_nf_venda_direta_liga_pedido');
    END IF;
    INSERT INTO xpm_pedido_fila_b2c (nf_id, shopify_id, pedido_id, status)
    VALUES (NEW.id, NEW.numero_pedido_loja, v_ped.id, 'pendente')
    ON CONFLICT (nf_id) DO NOTHING;
    RETURN NEW;
  END IF;

  IF v_ped.estagio IN ('pre_faturamento','faturado') THEN
    UPDATE pedidos SET estagio = 'pre_separacao' WHERE id = v_ped.id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (v_ped.id, 'roteado_mesa_sp', v_ped.estagio, 'pre_separacao',
            format('NF %s emitida pela MATRIZ: venda direta roteada para a Mesa de Expedição SP.', coalesce(NEW.numero,'?')),
            jsonb_build_object('centro','SITE-SP','emitente_cnpj',NEW.emitente_cnpj,'nf_id',NEW.id), true, 'sistema', 'fn_trg_nf_venda_direta_liga_pedido');
  END IF;
  RETURN NEW;
END $function$;
