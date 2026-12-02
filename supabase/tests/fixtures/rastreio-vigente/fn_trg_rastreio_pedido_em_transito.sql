CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_pedido_em_transito()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- 22/09/2026 — frente-fase-fisica-b2c, F3: o VAO DA POSTAGEM.
-- Ate aqui so a XPM (fase 5/6) e a Mesa SP levavam o pedido a em_transporte, e o rastreio
-- so tinha voz na ENTREGA. Quando a transportadora postava antes de a XPM reportar Embarcado,
-- o pedido ficava em pre_separacao com o objeto ja na rua.
-- FASE-FISICA-E-DE-QUEM-TOCA-A-CAIXA: os Correios tocaram a caixa, o registro obedece.
-- REGUA-VEM-DA-DIMENSAO: a ordem vem de pedido_estagio_canal, por canal — nada de lista fixa.
-- NF ausente NAO trava o avanco (foi essa rigidez que prendeu SHP-1304 por 4 dias); vira alerta.
declare
  v_ped record;
  v_ord_atual integer;
  v_ord_transporte integer;
begin
  if NEW.pedido_id is null then return NEW; end if;
  if NEW.estado_canonico is null or NEW.estado_canonico not in ('postado_coletado','em_transito') then
    return NEW;
  end if;
  if TG_OP = 'UPDATE' and OLD.estado_canonico is not distinct from NEW.estado_canonico then
    return NEW;
  end if;

  select p.id, p.estagio, p.canal into v_ped from pedidos p where p.id = NEW.pedido_id;
  if v_ped.id is null or v_ped.estagio is null then return NEW; end if;

  select c.ordem into v_ord_atual
    from pedido_estagio_canal c
   where c.canal = v_ped.canal and c.estagio_codigo = v_ped.estagio;
  select c.ordem into v_ord_transporte
    from pedido_estagio_canal c
   where c.canal = v_ped.canal and c.estagio_codigo = 'em_transporte';

  if v_ord_transporte is null then
    insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
    values (NEW.pedido_id, 'erro_automacao',
      format('Rastreio indicou postagem mas o canal "%s" nao tem em_transporte na regua — dimensao incompleta.', v_ped.canal),
      jsonb_build_object('erro_origem','fn_trg_rastreio_pedido_em_transito','canal',v_ped.canal,
        'codigo_rastreio', NEW.codigo_rastreio, 'estado_canonico', NEW.estado_canonico), true);
    return NEW;
  end if;

  if coalesce(v_ord_atual, -1) >= v_ord_transporte then return NEW; end if;

  perform fn_transicionar_pedido(NEW.pedido_id, 'em_transporte'::text, 'confirmacao_postagem_rastreio'::text,
    format('Transportadora registrou %s — pedido avancado para em transito',
           case NEW.estado_canonico when 'postado_coletado' then 'a postagem' else 'movimento em transito' end),
    jsonb_build_object('origem','pedido_rastreamento','codigo_rastreio', NEW.codigo_rastreio,
      'estado_canonico', NEW.estado_canonico, 'status_atual', NEW.status_atual,
      'estagio_anterior', v_ped.estagio), null::text);

  insert into pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
  values (NEW.pedido_id, 'mudou_estagio', v_ped.estagio, 'em_transporte',
    format('Rastreio %s: objeto em movimento — registro alinhado ao fisico', NEW.codigo_rastreio),
    jsonb_build_object('fonte','pedido_rastreamento','estado_canonico', NEW.estado_canonico,
      'codigo_rastreio', NEW.codigo_rastreio), true);

  if not exists (
    select 1 from nfs_emitidas n
     where n.pedido_venda_id = NEW.pedido_id and n.tipo = 'saida'
       and n.situacao = 'autorizada' and n.anulada_por_devolucao_em is null
  ) then
    insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
    values (NEW.pedido_id, 'alerta_disparado',
      'Objeto postado sem NF de saida autorizada — conferir o faturamento.',
      jsonb_build_object('origem','fn_trg_rastreio_pedido_em_transito','tipo','postado_sem_nf',
        'codigo_rastreio', NEW.codigo_rastreio), true);
  end if;

  return NEW;
end $function$