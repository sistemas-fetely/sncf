import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { garantirFilaFresca } from './useConciliacaoFilaFrescor';
import { lerAlertasNf, type LinhaAlertaNf, type ParNcmConfirmado } from '@/lib/acervo/alertasNfCatalogo';

export function useAlertasNfCatalogo() {
  return useQuery({ queryKey: ['catalogo-alertas-nf'], queryFn: async () => {
    await garantirFilaFresca();
    const linhas: LinhaAlertaNf[] = [];
    for (let de = 0; ; de += 1000) {
      const r = await supabase.from('mv_conciliacao_fila').select('linha_id,sku,cod_cadastro,nome_comercial,valor_destino').eq('regra', 'sncf_ncm_diverge_nf').order('linha_id').range(de, de + 999);
      if (r.error) throw r.error;
      linhas.push(...(r.data ?? []));
      if ((r.data?.length ?? 0) < 1000) break;
    }
    // A concurrent refresh may still be running: confirmed pairs disappear immediately as well.
    const confirmados: ParNcmConfirmado[] = [];
    const skus = [...new Set(linhas.flatMap(l => l.sku ? [l.sku] : []))];
    for (let de = 0; de < skus.length; de += 200) {
      for (let pagina = 0; ; pagina += 1000) {
        const r = await supabase.from('ncm_nf_confirmacao').select('sku,nf_numero,ncm_nf,ncm_cadastro').in('sku', skus.slice(de, de + 200)).order('id').range(pagina, pagina + 999);
        if (r.error) throw r.error;
        confirmados.push(...(r.data ?? []));
        if ((r.data?.length ?? 0) < 1000) break;
      }
    }
    return lerAlertasNf(linhas, confirmados);
  } });
}
