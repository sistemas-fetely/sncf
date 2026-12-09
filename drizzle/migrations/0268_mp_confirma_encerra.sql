SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_trg_reembolso_mp_confirmado_reavaliar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  -- MP-CONFIRMA-ENCERRA (09/12/2026): confirmação do reembolso no MP reavalia o encerramento da devolução do pedido.
  BEGIN
    PERFORM public.fn_devolucao_avaliar_encerramento(d.id)
       FROM public.devolucao d
      WHERE d.shopify_pedido_id = NEW.order_id AND d.status NOT IN ('encerrada','cancelada');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'reavaliar devolução após confirmação MP falhou (pedido %): %', NEW.order_id, SQLERRM;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_reembolso_mp_confirmado_reavaliar ON public.shopify_reembolso_mp_confirmacao;
CREATE TRIGGER trg_reembolso_mp_confirmado_reavaliar AFTER INSERT ON public.shopify_reembolso_mp_confirmacao
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_reembolso_mp_confirmado_reavaliar();

CREATE OR REPLACE FUNCTION public.fn_mp_saque_conta_propria(p_descricao text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH x AS (SELECT ltrim(regexp_replace(coalesce(substring(p_descricao from 'CONTA\s+(\S+)'),''), '\D','','g'),'0') AS dest)
  SELECT CASE WHEN (SELECT dest FROM x) = '' THEN true
              ELSE EXISTS (SELECT 1 FROM contas_bancarias cb, x
                            WHERE regexp_replace(coalesce(cb.numero_conta,''),'\D','','g') LIKE '%'||x.dest) END
$function$;

CREATE OR REPLACE FUNCTION public.fn_trg_mp_saque_contraparte()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- MP-SAQUE-TERCEIRO (09/12/2026): saque do MP para conta que não é da Fetely (ex.: reembolso a cliente)
  -- não nasce como transferência interna nem com contraparte Fetely.
  IF NEW.origem IN ('mp_release','mp_withdraw') AND NEW.descricao ILIKE 'MP SAQUE PARA CONTA%'
     AND NOT public.fn_mp_saque_conta_propria(NEW.descricao) THEN
    NEW.contraparte_nome := NULL;
    NEW.contraparte_documento := NULL;
    IF NEW.classe = 'transferencia_interna' THEN
      NEW.classe := NULL; NEW.classe_definida_por := NULL; NEW.regra_aplicada_id := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_mp_saque_contraparte ON public.movimentacoes_bancarias;
CREATE TRIGGER trg_mp_saque_contraparte BEFORE INSERT OR UPDATE OF classe, contraparte_documento ON public.movimentacoes_bancarias
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_mp_saque_contraparte();