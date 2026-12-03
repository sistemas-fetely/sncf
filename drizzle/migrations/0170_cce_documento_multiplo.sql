SET LOCAL lock_timeout = '3s';

ALTER TABLE public.contabil_documento_despesa_tipo ADD COLUMN multiplos_arquivos boolean NOT NULL DEFAULT false;
ALTER TABLE public.contabil_documento_despesa ADD COLUMN multiplo boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.contabil_documento_despesa.multiplo IS 'Espelho de contabil_documento_despesa_tipo.multiplos_arquivos (trigger); libera vários vigentes por competência';

ALTER TABLE public.contabil_documento_despesa_tipo DROP CONSTRAINT contabil_documento_despesa_tipo_pasta_check;
ALTER TABLE public.contabil_documento_despesa_tipo ADD CONSTRAINT contabil_documento_despesa_tipo_pasta_check CHECK (pasta IN ('consumo','aluguel','cupons','outros','pagamentos','cce'));
ALTER TABLE public.contabil_documento_despesa DROP CONSTRAINT contabil_documento_despesa_pasta_check;
ALTER TABLE public.contabil_documento_despesa ADD CONSTRAINT contabil_documento_despesa_pasta_check CHECK (pasta IN ('consumo','aluguel','cupons','outros','pagamentos','cce'));

CREATE FUNCTION public.fn_trg_contabil_documento_despesa_multiplo() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.multiplo := coalesce((SELECT multiplos_arquivos FROM contabil_documento_despesa_tipo WHERE id = NEW.tipo_id), false);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_contabil_documento_despesa_multiplo BEFORE INSERT OR UPDATE OF tipo_id ON public.contabil_documento_despesa
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_contabil_documento_despesa_multiplo();

CREATE FUNCTION public.fn_trg_contabil_documento_despesa_tipo_multiplo() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.multiplos_arquivos IS DISTINCT FROM OLD.multiplos_arquivos THEN
    RAISE EXCEPTION 'Não é possível mudar "vários arquivos por mês" de um documento esperado já cadastrado';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_contabil_documento_despesa_tipo_multiplo BEFORE UPDATE ON public.contabil_documento_despesa_tipo
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_contabil_documento_despesa_tipo_multiplo();

DROP INDEX public.contabil_documento_despesa_vigente;
CREATE UNIQUE INDEX contabil_documento_despesa_vigente ON public.contabil_documento_despesa (competencia, tipo_id) WHERE vigente AND tipo_id IS NOT NULL AND NOT multiplo;
CREATE UNIQUE INDEX contabil_documento_despesa_multiplo_sha ON public.contabil_documento_despesa (competencia, tipo_id, sha256) WHERE vigente AND multiplo;

CREATE TABLE public.contabil_documento_despesa_sem_ocorrencia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competencia date NOT NULL,
  tipo_id uuid NOT NULL REFERENCES public.contabil_documento_despesa_tipo(id),
  declarado_por uuid NOT NULL,
  declarado_em timestamptz NOT NULL DEFAULT now(),
  vigente boolean NOT NULL DEFAULT true
);
GRANT SELECT ON public.contabil_documento_despesa_sem_ocorrencia TO authenticated;
GRANT ALL ON public.contabil_documento_despesa_sem_ocorrencia TO service_role;
ALTER TABLE public.contabil_documento_despesa_sem_ocorrencia ENABLE ROW LEVEL SECURITY;
CREATE POLICY doc_despesa_sem_ocorrencia_ler ON public.contabil_documento_despesa_sem_ocorrencia FOR SELECT TO authenticated USING (public.pode_ler_tabela('remessas_contador'));
CREATE UNIQUE INDEX contabil_documento_despesa_sem_ocorrencia_vigente ON public.contabil_documento_despesa_sem_ocorrencia (competencia, tipo_id) WHERE vigente;

CREATE OR REPLACE FUNCTION public.fn_contabil_documento_despesa_guardar(p_competencia date, p_tipo_id uuid, p_pasta text, p_storage_path text, p_nome text, p_sha256 text, p_bytes bigint, p_descricao text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_ini date := date_trunc('month', p_competencia)::date; v_pasta text := p_pasta; v_id uuid; v_multiplo boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.usuario_tem_acao('acao.contabil_documento_despesa.enviar') THEN RAISE EXCEPTION 'Sem permissão para enviar documento de despesa'; END IF;
  IF p_tipo_id IS NOT NULL THEN
    SELECT pasta, multiplos_arquivos INTO v_pasta, v_multiplo FROM contabil_documento_despesa_tipo WHERE id = p_tipo_id AND ativo FOR UPDATE;
    IF v_pasta IS NULL THEN RAISE EXCEPTION 'Documento esperado inativo ou inexistente'; END IF;
  ELSIF v_pasta NOT IN ('cupons','outros') THEN RAISE EXCEPTION 'Documento avulso vai para cupons ou outros';
  END IF;
  IF p_storage_path NOT LIKE 'despesas/' || to_char(v_ini,'YYYY-MM') || '/' || v_pasta || '/%' OR p_storage_path LIKE '%..%' THEN RAISE EXCEPTION 'Caminho do documento inválido'; END IF;
  IF p_sha256 !~ '^[a-f0-9]{64}$' OR p_bytes <= 0 OR nullif(trim(p_nome),'') IS NULL THEN RAISE EXCEPTION 'Metadados do arquivo inválidos'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'contabil' AND name = p_storage_path) THEN RAISE EXCEPTION 'Arquivo não encontrado no armazenamento'; END IF;
  IF v_multiplo THEN
    IF EXISTS (SELECT 1 FROM contabil_documento_despesa WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente AND sha256 = p_sha256) THEN
      RAISE EXCEPTION 'Este arquivo (%) já foi enviado nesta competência', p_nome;
    END IF;
    UPDATE contabil_documento_despesa_sem_ocorrencia SET vigente = false WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente;
  ELSIF p_tipo_id IS NOT NULL THEN
    UPDATE contabil_documento_despesa SET vigente = false WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente;
  END IF;
  INSERT INTO contabil_documento_despesa (competencia, tipo_id, pasta, storage_path, nome_arquivo, sha256, bytes, descricao, enviado_por)
  VALUES (v_ini, p_tipo_id, v_pasta, p_storage_path, p_nome, p_sha256, p_bytes, nullif(trim(coalesce(p_descricao,'')),''), auth.uid()) RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

CREATE FUNCTION public.fn_contabil_documento_despesa_sem_ocorrencia(p_competencia date, p_tipo_id uuid, p_desfazer boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_ini date := date_trunc('month', p_competencia)::date; v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.usuario_tem_acao('acao.contabil_documento_despesa.enviar') THEN RAISE EXCEPTION 'Sem permissão para declarar documento de despesa'; END IF;
  PERFORM 1 FROM contabil_documento_despesa_tipo WHERE id = p_tipo_id AND ativo FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Documento esperado inativo ou inexistente'; END IF;
  IF coalesce(p_desfazer, false) THEN
    UPDATE contabil_documento_despesa_sem_ocorrencia SET vigente = false WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Não há declaração de "não houve no mês" para desfazer'; END IF;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'desfeito', true);
  END IF;
  IF EXISTS (SELECT 1 FROM contabil_documento_despesa WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente) THEN
    RAISE EXCEPTION 'Há arquivo enviado neste mês; remova-o antes de declarar que não houve';
  END IF;
  IF EXISTS (SELECT 1 FROM contabil_documento_despesa_sem_ocorrencia WHERE competencia = v_ini AND tipo_id = p_tipo_id AND vigente) THEN
    RAISE EXCEPTION 'Já declarado que não houve no mês';
  END IF;
  INSERT INTO contabil_documento_despesa_sem_ocorrencia (competencia, tipo_id, declarado_por) VALUES (v_ini, p_tipo_id, auth.uid()) RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_contabil_documento_despesa_sem_ocorrencia(date,uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contabil_documento_despesa_sem_ocorrencia(date,uuid,boolean) TO authenticated, service_role;

CREATE FUNCTION public.fn_contabil_documento_despesa_remover(p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_multiplo boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.usuario_tem_acao('acao.contabil_documento_despesa.enviar') THEN RAISE EXCEPTION 'Sem permissão para remover documento de despesa'; END IF;
  SELECT multiplo INTO v_multiplo FROM contabil_documento_despesa WHERE id = p_id AND vigente FOR UPDATE;
  IF v_multiplo IS NULL THEN RAISE EXCEPTION 'Arquivo inexistente ou já removido'; END IF;
  IF NOT v_multiplo THEN RAISE EXCEPTION 'Só arquivos de documento com vários arquivos por mês podem ser removidos; envie um substituto'; END IF;
  UPDATE contabil_documento_despesa SET vigente = false WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_contabil_documento_despesa_remover(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_contabil_documento_despesa_remover(uuid) TO authenticated, service_role;

INSERT INTO public.acao_superficie (rota, arquivo, rotulo, dispara, guarda_atual, risco, permissao_id, origem)
SELECT '/administrativo/contabilidade/pacote', 'src/components/contabil/DocumentosDespesaMes.tsx', a.rotulo, a.dispara, 'usuario_tem_acao', 'MEDIO', p.id, 'lovable'
  FROM (VALUES ('Não houve no mês','fn_contabil_documento_despesa_sem_ocorrencia'), ('Remover arquivo do mês','fn_contabil_documento_despesa_remover')) a(rotulo, dispara)
  JOIN public.permissoes_catalogo p ON p.slug = 'acao.contabil_documento_despesa.enviar';

INSERT INTO public.contabil_documento_despesa_tipo (nome, pasta, periodicidade, local, ativo, multiplos_arquivos)
VALUES ('Cartas de correção (CC-e) das NFs de saída', 'cce', 'mensal', 'Bling', true, true)
ON CONFLICT DO NOTHING;