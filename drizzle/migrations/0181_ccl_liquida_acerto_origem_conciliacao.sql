SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.trg_fn_ccl_liquida_acerto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- ACERTO-LIQUIDA-COM-O-DINHEIRO (16/09/2026, trilho F2): recebimento no razão com valor
-- igual (±0,01) ao ÚNICO acerto confirmado do parceiro liquida o acerto. 0 ou N candidatos:
-- não adivinha — liquidação manual pela tela.
declare v_n int; v_ace record;
begin
  if new.tipo <> 'recebimento' then return new; end if;
  select count(*) into v_n from consignado_acerto
   where parceiro_id = new.parceiro_id and status = 'confirmado'
     and abs(valor_total - new.valor) <= 0.01;
  if v_n = 1 then
    select * into v_ace from consignado_acerto
     where parceiro_id = new.parceiro_id and status = 'confirmado'
       and abs(valor_total - new.valor) <= 0.01 for update;
    update consignado_acerto
       set status='liquidado', data_liquidacao = new.data_recebimento, updated_at = now()
     where id = v_ace.id;
    if v_ace.titulo_id is not null then
      insert into evento_titulo (titulo_id, tipo_evento, ator, origem, payload)
      values (v_ace.titulo_id, 'acerto_consignado_liquidado', 'sistema', 'CONCILIACAO',
        jsonb_build_object('acerto', v_ace.numero, 'valor', v_ace.valor_total,
          'conta_cliente_lancamento_id', new.id, 'trigger', 'trg_fn_ccl_liquida_acerto'));
    end if;
  end if;
  return new;
end $function$;