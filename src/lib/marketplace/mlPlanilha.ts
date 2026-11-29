// Textos das colunas vindas da planilha "Modifique seus anúncios" do ML (29/11/2026).
import { formatBRL } from '@/lib/format-currency';

export interface AnuncioPlanilha {
  mlb: string; tipo_anuncio: string | null; atacado: { qtd: number; preco: number }[] | null; categoria: string | null;
  envio_altura_cm: number | null; envio_largura_cm: number | null; envio_profundidade_cm: number | null; envio_peso_kg: number | null;
}
export function atacadoTexto(a: AnuncioPlanilha['atacado']): string {
  if (!a?.length) return '';
  const min = Math.min(...a.map(f => Number(f.preco)));
  return `${a.length} ${a.length === 1 ? 'faixa' : 'faixas'} · a partir de ${formatBRL(min)}`;
}
const n = (v: number | null) => v == null ? '?' : Number(v).toLocaleString('pt-BR');
export function envioTexto(p: AnuncioPlanilha): string {
  if ([p.envio_altura_cm, p.envio_largura_cm, p.envio_profundidade_cm, p.envio_peso_kg].every(v => v == null)) return '';
  return `${n(p.envio_altura_cm)}×${n(p.envio_largura_cm)}×${n(p.envio_profundidade_cm)} cm · ${n(p.envio_peso_kg)} kg`;
}
/** "Só no Mercado Livre": MLB da ficha técnica que não está no espelho do Bling. */
export function soNoMl<T extends { mlb: string }>(fichas: T[], mlbsBling: Set<string>): T[] {
  return fichas.filter(f => !mlbsBling.has(f.mlb));
}
