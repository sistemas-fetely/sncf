SET LOCAL lock_timeout = '3s';

DO $$
DECLARE v_nome text; v_def text;
BEGIN
  SELECT conname, pg_get_constraintdef(oid) INTO v_nome, v_def
  FROM pg_constraint WHERE conrelid = 'public.pedido_eventos'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%tipo_evento%';
  IF v_def NOT LIKE '%''coerencia_ok''%' THEN
    v_def := replace(replace(v_def, ' NOT VALID', ''), ']))', ', ''coerencia_ok''::text]))');
    EXECUTE format('ALTER TABLE public.pedido_eventos DROP CONSTRAINT %I', v_nome);
    EXECUTE format('ALTER TABLE public.pedido_eventos ADD CONSTRAINT %I %s NOT VALID', v_nome, v_def);
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.fn_pedido_coerencia_diag(jsonb, numeric);

CREATE OR REPLACE FUNCTION public.fn_pedido_coerencia_diag(p_itens jsonb, p_valor_bruto numeric, p_desconto numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with linhas as (
    select coalesce(
             nullif(e->>'subtotal','')::numeric,
             (e->>'quantidade')::numeric
               * coalesce(nullif(e->>'preco_unitario','')::numeric,
                          nullif(e->>'valor_unitario','')::numeric)
           ) as v
    from jsonb_array_elements(
           case when jsonb_typeof(p_itens) = 'array' then p_itens else '[]'::jsonb end
         ) e
  ),
  agg as (
    select count(*) n,
           count(*) filter (where v is null) sem_valor,
           sum(v) soma
    from linhas
  ),
  d as (select coalesce(p_desconto, 0) as desc_)
  select case
    when a.n = 0 or p_valor_bruto is null then
      jsonb_build_object('status','nao_verificavel','motivo','sem itens ou sem valor_bruto',
                         'n_itens', a.n)
    when a.sem_valor > 0 then
      jsonb_build_object('status','nao_verificavel',
                         'motivo', format('%s linha(s) sem subtotal e sem preco unitario', a.sem_valor),
                         'n_itens', a.n, 'linhas_sem_valor', a.sem_valor)
    when abs(round(a.soma,2) - round(p_valor_bruto,2)) <= 0.05
      or (d.desc_ > 0 and abs(round(a.soma,2) - round(d.desc_,2) - round(p_valor_bruto,2)) <= 0.05) then
      jsonb_build_object('status','ok','n_itens', a.n,
                         'soma_itens', round(a.soma,2),
                         'valor_bruto', round(p_valor_bruto,2),
                         'diferenca', round(a.soma - p_valor_bruto,2))
        || case when d.desc_ > 0 then jsonb_build_object('desconto', round(d.desc_,2)) else '{}'::jsonb end
    else
      jsonb_build_object('status','divergente','n_itens', a.n,
                         'soma_itens', round(a.soma,2),
                         'valor_bruto', round(p_valor_bruto,2),
                         'diferenca', round(a.soma - p_valor_bruto,2))
        || case when d.desc_ > 0 then jsonb_build_object('desconto', round(d.desc_,2)) else '{}'::jsonb end
  end
  from agg a, d;
$function$;

CREATE OR REPLACE FUNCTION public.fn_trg_pedido_coerencia()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_diag jsonb;
  v_desc numeric := 0;
begin
  if NEW.id_externo like 'SHP-%' then
    select coalesce(max(discount_amount), 0) into v_desc
    from public.shopify_pedidos
    where order_name = '#' || substring(NEW.id_externo from 5);
  end if;
  v_diag := public.fn_pedido_coerencia_diag(NEW.itens_json, NEW.valor_bruto, coalesce(v_desc, 0));
  NEW.coerencia_status        := v_diag->>'status';
  NEW.coerencia_diag          := v_diag;
  NEW.coerencia_verificada_em := now();
  return NEW;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fn_trg_pedido_coerencia_evento()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if NEW.coerencia_status = 'divergente'
     and (TG_OP = 'INSERT' or coalesce(OLD.coerencia_status,'') <> 'divergente') then
    insert into public.pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
    values (
      NEW.id, 'erro_automacao',
      format('QUARENTENA DE COERENCIA: itens somam R$ %s mas valor_bruto e R$ %s (diferenca R$ %s)',
             NEW.coerencia_diag->>'soma_itens',
             NEW.coerencia_diag->>'valor_bruto',
             NEW.coerencia_diag->>'diferenca'),
      NEW.coerencia_diag || jsonb_build_object('origem_deteccao','trg_pedido_coerencia'),
      true
    );
  elsif TG_OP = 'UPDATE' and OLD.coerencia_status = 'divergente'
        and coalesce(NEW.coerencia_status,'') <> 'divergente' then
    insert into public.pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
    values (
      NEW.id, 'coerencia_ok',
      case when coalesce((NEW.coerencia_diag->>'desconto')::numeric, 0) > 0
           then 'Coerência resolvida: diferença explicada pelo desconto da Shopify'
           else 'Coerência resolvida' end,
      NEW.coerencia_diag,
      true
    );
  end if;
  return null;
end;
$function$;

-- O status é mudado pelo trigger BEFORE (fora da lista SET), então o AFTER precisa olhar também as colunas de origem.
DROP TRIGGER IF EXISTS trg_pedido_coerencia_evento ON public.pedidos;
CREATE TRIGGER trg_pedido_coerencia_evento AFTER INSERT OR UPDATE OF coerencia_status, itens_json, valor_bruto
  ON public.pedidos FOR EACH ROW EXECUTE FUNCTION public.fn_trg_pedido_coerencia_evento();

update public.pedidos set valor_bruto = valor_bruto where id_externo like 'SHP-%' and coerencia_status = 'divergente';