SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_nf_reenvio_aguarda_substituicao(p_nf_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM nfs_emitidas n
      JOIN devolucao d
        ON d.pedido_id = n.pedido_venda_id
       AND d.finalidade = 'devolucao'
       AND d.desfecho = 'reenvio'
       AND d.status <> 'cancelada'
     WHERE n.id = p_nf_id
       AND d.nf_substituta_id IS DISTINCT FROM n.id
       AND (
         n.vinculo_origem = 'reenvio'
         OR (coalesce(n.bling_id, '') ~ '^\d+$' AND d.nf_sub_bling_id = n.bling_id::bigint)
       )
  );
$function$;
REVOKE ALL ON FUNCTION public.fn_nf_reenvio_aguarda_substituicao(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_nf_reenvio_aguarda_substituicao(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_trg_nf_enfileira_xpm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare v_cod text;
begin
  if NEW.pedido_venda_id is null then return NEW; end if;
  if coalesce(NEW.situacao,'') not in ('emitida','autorizada') then return NEW; end if;

  -- REENVIO-B2C (03/12/2026, Flávio): antes da substituição a NF não entra na fila.
  -- Depois do aceite da nova expedição, fn_devolucao_reenvio_xpm_registrar enfileira com o código novo.
  if public.fn_nf_reenvio_aguarda_substituicao(NEW.id) then return NEW; end if;

  if exists (select 1 from xpm_nf_bloqueio b
              where b.pedido_id = NEW.pedido_venda_id and b.ativo) then
    return NEW;
  end if;

  select xpm_expedicao_codigo into v_cod from pedidos
   where id = NEW.pedido_venda_id and cancelado_em is null;

  if v_cod is null then return NEW; end if;

  -- REFATURAR (27/10/2026): NF substituta com a carga ja fora do CD nao vai para a XPM.
  if exists (select 1 from devolucao dv join pedidos p on p.id = dv.pedido_id
              where dv.nf_substituta_id = NEW.id and dv.finalidade = 'refaturar'
                and p.estagio in ('em_transporte','entregue')) then
    return NEW;
  end if;

  -- GUARD-NF-JA-NO-ESPELHO (24/08/2026)
  if fn_xpm_nf_ja_no_espelho(v_cod, NEW.id) then
    if not exists (
      select 1 from pedido_eventos e
       where e.pedido_id = NEW.pedido_venda_id
         and e.metadata->>'guard' = 'GUARD-NF-JA-NO-ESPELHO'
         and e.metadata->>'nf_id' = NEW.id::text
    ) then
      begin
        insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
        values (NEW.pedido_venda_id, 'anotacao',
          format('NF %s nao enfileirada para a XPM: ja atribuida na expedicao %s (conferido no espelho por chave de acesso). GUARD-NF-JA-NO-ESPELHO.',
                 coalesce(NEW.numero,'?'), v_cod),
          jsonb_build_object('guard','GUARD-NF-JA-NO-ESPELHO',
                             'expedicao_codigo', v_cod, 'nf_id', NEW.id), true);
      exception when others then null; end;
    end if;
    return NEW;
  end if;

  begin
    insert into xpm_nf_fila (nf_id, pedido_id, expedicao_codigo, status)
    values (NEW.id, NEW.pedido_venda_id, v_cod, 'aguardando_xpm')
    on conflict (nf_id) do nothing;
  exception when others then
    begin
      insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
      values (NEW.pedido_venda_id, 'erro_automacao',
        format('Falha ao enfileirar NF %s para a XPM: %s', coalesce(NEW.numero,'?'), SQLERRM),
        jsonb_build_object('erro_origem','fn_trg_nf_enfileira_xpm','nf_id',NEW.id), true);
    exception when others then null; end;
  end;
  return NEW;
end; $function$;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_xpm_registrar(p_nf_id uuid, p_ok boolean, p_erro text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE d record; v_cod text;
BEGIN
  SELECT * INTO d FROM devolucao WHERE nf_substituta_id = p_nf_id AND finalidade = 'devolucao' AND desfecho = 'reenvio' AND status <> 'cancelada' FOR UPDATE;
  IF d.id IS NULL THEN RETURN jsonb_build_object('ok', true, 'reenvio', false); END IF;
  IF d.reenvio_status = 'concluido' THEN RETURN jsonb_build_object('ok', true, 'ja_concluido', true); END IF;
  IF NOT p_ok THEN
    UPDATE devolucao SET reenvio_status = 'erro', reenvio_erro = left(coalesce(p_erro,'erro sem mensagem'), 1000), reenvio_em = now() WHERE id = d.id;
    RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'erro');
  END IF;
  SELECT xpm_expedicao_codigo INTO v_cod FROM pedidos WHERE id = d.pedido_id;
  IF v_cod IS NULL THEN RAISE EXCEPTION 'Reenvio %: XPM confirmou mas o pedido ficou sem código de expedição.', d.numero; END IF;

  -- A nova expedição só existe agora, após o aceite da XPM: inserir ou reapontar a NF para ela.
  -- A esteira continua represada em aguardando_xpm até o Conferido, como toda NF da XPM.
  INSERT INTO xpm_nf_fila (nf_id, pedido_id, expedicao_codigo, status)
  VALUES (p_nf_id, d.pedido_id, v_cod, 'aguardando_xpm')
  ON CONFLICT (nf_id) DO UPDATE SET
    pedido_id = EXCLUDED.pedido_id,
    expedicao_codigo = EXCLUDED.expedicao_codigo,
    status = 'aguardando_xpm',
    tentativas = 0,
    ultimo_erro = NULL,
    enfileirado_em = now(),
    ultima_tentativa_em = NULL,
    enviado_em = NULL,
    reenfileirado_por = NULL,
    encerrado_em = NULL,
    encerrado_motivo = NULL;

  -- 02/12/2026 (Flávio): reenvio concluído NÃO encerra a devolução; ela fecha pelo encerramento automático normal.
  UPDATE devolucao SET reenvio_status = 'concluido', reenvio_erro = NULL, reenvio_em = now()
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (d.pedido_id, 'devolucao', format('%s · reenvio enviado à XPM como %s (expedição anterior %s).', d.numero, v_cod, coalesce(d.reenvio_xpm_anterior,'—')),
          jsonb_build_object('devolucao_id', d.id, 'finalidade', 'reenvio', 'expedicao_codigo', v_cod), true);
  RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'concluido', 'expedicao_codigo', v_cod);
END $function$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_xpm_registrar(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_xpm_registrar(uuid, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_substituir(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_substituir(uuid, uuid) TO service_role;