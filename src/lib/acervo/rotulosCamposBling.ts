// Rótulos compartilhados pela correção individual e pela grade de Divergências.
export const rotulosCamposBling: Record<string, string> = {
  nome: 'Nome', preco: 'Preço', gtin: 'GTIN', pesoLiquido: 'Peso líquido (kg)',
  pesoBruto: 'Peso bruto (kg)', largura: 'Largura', altura: 'Altura', profundidade: 'Profundidade',
  ncm: 'NCM', cest: 'CEST', situacao: 'Situação do card', grupoTributario: 'Grupo tributário',
  origem: 'Origem fiscal', marca: 'Marca', unidadeMedida: 'Unidade das medidas',
  gtinEmbalagem: 'DUN (GTIN da caixa)', itensPorCaixa: 'Itens por caixa', fotos: 'Fotos',
};

export function mostrarCampoBling(campo: string, valor: unknown): string {
  if (valor == null || valor === '') return '—';
  if (campo === 'fotos' && typeof valor === 'string') return valor.split(' · ')[0] ?? valor;
  if (campo === 'unidadeMedida') return ({ '1': 'Metros', '2': 'Centímetros', '3': 'Milímetros' } as Record<string, string>)[String(valor)] ?? '(vazio)';
  return typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
}