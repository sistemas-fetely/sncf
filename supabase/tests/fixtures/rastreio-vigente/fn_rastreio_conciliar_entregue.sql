CREATE OR REPLACE FUNCTION public.fn_rastreio_conciliar_entregue(p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record; v_aplicados int := 0; v_alertados int := 0; v_erros int := 0;
  v_detalhe jsonb := '[]'::jsonb; v_fonte text; v_rotulo text; v_quando timestamptz;
begin
  -- RASTREIO-JA-ENTREGUE-PRECISA-CONCILIADOR (25/08/2026) + DUPLA-TESTEMUNHA (30/09/2026):
  -- aplica a mesma regra do trigger para o passivo, agora registrando QUAL fonte confirmou.
  for r in
    select ra.id, ra.codigo_rastreio, ra.status_atual, ra.data_ultima_atualizacao,
           ra.entregue_fonte, ra.entregue_confirmado_em,
           p.id as pedido_id, p.id_externo, p.estagio
    from pedido_rastreamento ra
    join pedidos p on p.id = ra.pedido_id and p.cancelado_em is null
    where ra.entregue and p.estagio <> 'entregue'
    order by p.id_externo
  loop
    begin
      v_fonte  := coalesce(r.entregue_fonte, 'correios');
      v_rotulo := case v_fonte when 'shopify' then 'Shopify (fulfillment)' when 'marketplace' then 'rastreio do marketplace (Bling)' else 'rastreio dos Correios' end;
      v_quando := coalesce(r.entregue_confirmado_em, r.data_ultima_atualizacao, now());

      if r.estagio not in ('faturado','em_transporte') then
        v_alertados := v_alertados + 1;
        if not p_dry_run then
          insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
          values (r.pedido_id, 'alerta_disparado',
            'Entrega confirmada por ' || v_rotulo || ' mas pedido esta em estagio incompativel - avanco nao aplicado.',
            jsonb_build_object('origem','fn_rastreio_conciliar_entregue',
              'tipo','entrega_em_estagio_incompativel', 'entregue_fonte', v_fonte,
              'codigo_rastreio', r.codigo_rastreio, 'estagio_no_momento', r.estagio), true);
        end if;
        v_detalhe := v_detalhe || jsonb_build_object('pedido', r.id_externo, 'acao','alerta', 'estagio', r.estagio);
        continue;
      end if;

      if not p_dry_run then
        perform fn_transicionar_pedido(r.pedido_id, 'entregue'::text,
          ('confirmacao_rastreio_' || v_fonte)::text,
          'Entrega confirmada por ' || v_rotulo,
          jsonb_build_object('origem','fn_rastreio_conciliar_entregue', 'entregue_fonte', v_fonte,
            'codigo_rastreio', r.codigo_rastreio, 'status_atual', r.status_atual), null::text);

        update pedidos
           set entregue_em = v_quando,
               entregue_metodo = 'rastreio_' || v_fonte,
               area_atual = 'nenhuma', proxima_acao = null
         where id = r.pedido_id;

        insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
        values (r.pedido_id, 'entregue', 'Entrega confirmada por ' || v_rotulo,
          jsonb_build_object('fonte','fn_rastreio_conciliar_entregue', 'entregue_fonte', v_fonte,
            'codigo_rastreio', r.codigo_rastreio, 'status_atual', r.status_atual), true);
      end if;

      v_aplicados := v_aplicados + 1;
    exception when others then
      v_erros := v_erros + 1;
      v_detalhe := v_detalhe || jsonb_build_object('pedido', r.id_externo, 'erro', SQLERRM);
    end;
  end loop;

  return jsonb_build_object('ok', true, 'dry_run', p_dry_run,
    'aplicados', v_aplicados, 'alertados', v_alertados, 'erros', v_erros,
    'detalhe', case when jsonb_array_length(v_detalhe) > 25
                    then jsonb_build_array('truncado', jsonb_array_length(v_detalhe))
                    else v_detalhe end);
end; $function$