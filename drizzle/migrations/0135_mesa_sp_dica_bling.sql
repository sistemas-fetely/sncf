SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_pedido_mesa_sp_status(p_pedido_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- BANCADA-SP-TRAVA (19/10/2026): etapa da Mesa SP para a faixa da tela do pedido B2B.
DECLARE v record; v_ini timestamptz; v_conf boolean; v_desp boolean;
BEGIN
  SELECT p.canal, p.estagio, p.bling_id_destino, (SELECT cs.codigo FROM public.centro_distribuicao cs WHERE cs.id = public.fn_estabelecimento_fiscal(c.id)) AS codigo INTO v FROM pedidos p LEFT JOIN centro_distribuicao c ON c.id = p.origem_centro_id WHERE p.id = p_pedido_id;
  IF v.codigo IS DISTINCT FROM 'SITE-SP' OR v.canal <> 'B2B' THEN RETURN jsonb_build_object('na_mesa_sp', false); END IF;
  SELECT max(criado_em) INTO v_ini FROM pedido_eventos WHERE pedido_id = p_pedido_id AND tipo_evento = 'mesa_separacao_iniciada';
  v_conf := EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = p_pedido_id AND tipo_evento = 'mesa_conferencia_ok' AND criado_em >= coalesce(v_ini, '-infinity'));
  v_desp := EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = p_pedido_id AND tipo_evento = 'mesa_despachado');
  RETURN CASE
    WHEN v.estagio = 'pre_separacao' THEN jsonb_build_object('na_mesa_sp', true, 'etapa', 'fila', 'travado', false,
      'rotulo', 'Na fila da Expedição SP', 'dica', 'A Mesa SP separa este pedido. Dá para voltar ao XPM-SC até a Mesa puxar.')
    WHEN v.estagio = 'em_separacao' THEN jsonb_build_object('na_mesa_sp', true, 'etapa', CASE WHEN v_conf THEN 'embalagem' ELSE 'separacao' END, 'travado', true,
      'rotulo', CASE WHEN v_conf THEN 'Em embalagem na Mesa SP' ELSE 'Em separação e conferência na Mesa SP' END,
      'dica', 'Fase, itens e cancelamento só mudam pela Mesa. Para mexer, use "Devolver p/ fila" na Expedição SP.')
    WHEN v.estagio = 'pre_faturamento' THEN jsonb_build_object('na_mesa_sp', true, 'etapa', 'aguardando_nf', 'travado', false,
      'rotulo', 'Embalado na Mesa SP — aguardando NF', 'dica', CASE WHEN v.bling_id_destino IS NOT NULL THEN 'Já está no Bling — emitir a NF pela matriz SP.' ELSE 'Enviar ao Bling; a NF sai pela matriz SP.' END)
    WHEN v.estagio = 'faturado' AND NOT v_desp THEN jsonb_build_object('na_mesa_sp', true, 'etapa', 'aguardando_coleta', 'travado', false,
      'rotulo', 'NF emitida — aguardando despacho na Mesa SP', 'dica', 'O despacho é registrado na Expedição SP.')
    WHEN v_desp THEN jsonb_build_object('na_mesa_sp', true, 'etapa', 'despachado', 'travado', false,
      'rotulo', 'Despachado pela Mesa SP', 'dica', null)
    ELSE jsonb_build_object('na_mesa_sp', false) END;
END $function$;