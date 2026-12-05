SET LOCAL lock_timeout = '3s';
ALTER TABLE public.correios_servico_codigo ADD COLUMN IF NOT EXISTS oferece_venda boolean NOT NULL DEFAULT true;
ALTER TABLE public.correios_servico_codigo ADD COLUMN IF NOT EXISTS aviso_operacao text NULL;
COMMENT ON COLUMN public.correios_servico_codigo.oferece_venda IS 'Se o serviço aparece nas cotações de venda.';
COMMENT ON COLUMN public.correios_servico_codigo.aviso_operacao IS 'Texto que a Mesa SP mostra quando o operador escolhe o serviço.';