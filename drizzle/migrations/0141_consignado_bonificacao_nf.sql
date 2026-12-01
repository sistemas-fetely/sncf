SET LOCAL lock_timeout = '3s';

CREATE TABLE public.consignado_bonificacao_nf_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  natureza_operacao_id uuid NOT NULL REFERENCES public.naturezas_operacao(id),
  gera_nf boolean NOT NULL DEFAULT true,
  transmite_automatico boolean NOT NULL DEFAULT false,
  observacao text,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.consignado_bonificacao_nf_config TO authenticated;
GRANT ALL ON public.consignado_bonificacao_nf_config TO service_role;
ALTER TABLE public.consignado_bonificacao_nf_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Leitura autenticada da config de NF de bonificacao" ON public.consignado_bonificacao_nf_config FOR SELECT TO authenticated USING (true);
INSERT INTO public.consignado_bonificacao_nf_config (natureza_operacao_id, gera_nf, transmite_automatico, observacao)
VALUES ('fdf435a5-8d55-4cae-9380-11580050f032', true, false, 'Fase rascunho: a 1a NF e conferida no Bling pela Escrita antes de ligar a transmissao.');

CREATE TABLE public.consignado_bonificacao_nf (
  lancamento_id uuid PRIMARY KEY REFERENCES public.consignado_acordo_lancamento(id),
  referencia text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('gerando','rascunho','transmitida','erro')),
  bling_nfe_id bigint UNIQUE,
  numero text,
  natureza_conferida boolean NOT NULL DEFAULT false,
  erro text,
  tentativas integer NOT NULL DEFAULT 0,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.consignado_bonificacao_nf TO authenticated;
GRANT ALL ON public.consignado_bonificacao_nf TO service_role;
ALTER TABLE public.consignado_bonificacao_nf ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Leitura autenticada das NFs de bonificacao do consignado" ON public.consignado_bonificacao_nf FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.fn_nf_e_bonificacao_consignado(p_bling_id text, p_numero_pedido_loja text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM consignado_bonificacao_nf b
                  WHERE (p_bling_id IS NOT NULL AND b.bling_nfe_id::text = p_bling_id)
                     OR (nullif(btrim(coalesce(p_numero_pedido_loja,'')),'') IS NOT NULL AND b.referencia = btrim(p_numero_pedido_loja)));
$$;

CREATE OR REPLACE FUNCTION public.fn_trg_nf_bonificacao_consignado_vincula()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE consignado_acordo_lancamento l SET nf_bonificacao_id = NEW.id, atualizado_em = now()
    FROM consignado_bonificacao_nf b
   WHERE b.lancamento_id = l.id AND l.nf_bonificacao_id IS NULL
     AND ((NEW.bling_id IS NOT NULL AND b.bling_nfe_id::text = NEW.bling_id)
          OR b.referencia = btrim(coalesce(NEW.numero_pedido_loja,'')));
  RETURN NEW;
END $$;
CREATE TRIGGER trg_nf_bonificacao_consignado_vincula AFTER INSERT OR UPDATE OF bling_id, numero_pedido_loja ON public.nfs_emitidas
  FOR EACH ROW WHEN (NEW.bling_id IS NOT NULL OR NEW.numero_pedido_loja IS NOT NULL)
  EXECUTE FUNCTION public.fn_trg_nf_bonificacao_consignado_vincula();

-- CONSIGNADO-BONIFICACAO-NF (01/12/2026): NF de bonificacao do acordo e so documento; a mercadoria
-- ja saiu do centro CONSIG-* na efetivacao. A baixa por NF ignora essas notas.
DROP TRIGGER trg_baixa_estoque_nf ON public.nfs_emitidas;
CREATE TRIGGER trg_baixa_estoque_nf AFTER INSERT OR UPDATE OF situacao ON public.nfs_emitidas
  FOR EACH ROW WHEN (NOT public.fn_nf_e_bonificacao_consignado(NEW.bling_id, NEW.numero_pedido_loja))
  EXECUTE FUNCTION public.trg_baixa_estoque_nf();