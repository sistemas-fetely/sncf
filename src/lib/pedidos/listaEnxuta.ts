// B2C-TELA-ENXUTA: regras compartilhadas da lista de pedidos B2C e da Gestão Site SP.

/** Visão da lista: operação (padrão) ou histórico (entregue/encerrado/cancelado). */
export type VisaoLista = "andamento" | "historico";

/** Estágios que não são fila: saem dos cards e vivem só no Histórico. */
export const ESTAGIOS_HISTORICO = ["entregue", "encerrado", "cancelado"] as const;

export function lerVisaoLista(valor: string | null | undefined): VisaoLista {
  return valor === "historico" ? "historico" : "andamento";
}

export function ehEstagioHistorico(estagio: string | null | undefined, terminal = false): boolean {
  return terminal || (ESTAGIOS_HISTORICO as readonly string[]).includes(estagio ?? "");
}

/** A linha pertence à visão? Busca livre e estágio escolhido à mão passam por cima da visão. */
export function naVisao(visao: VisaoLista, historico: boolean, opcoes: { busca?: boolean; estagioEscolhido?: boolean } = {}): boolean {
  if (opcoes.busca || opcoes.estagioEscolhido) return true;
  return visao === "historico" ? historico : !historico;
}

// Palavras que não acrescentam informação ao chip ("aguardando faturamento" = "a faturar").
const GENERICAS = new Set(["aguar", "pende", "falta", "fazer", "esper", "agora", "pedid", "etapa"]);
const VAZIAS = new Set(["a", "o", "e", "de", "da", "do", "no", "na", "em", "para", "por", "ao", "os", "as", "um", "uma"]);

function radicais(texto: string): string[] {
  return texto
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")
    .filter((t) => t && !VAZIAS.has(t))
    .map((t) => t.slice(0, 5));
}

/** Linha curta abaixo do chip de estágio: some quando só repete o estágio. */
export function linhaSituacao(estagioRotulo: string | null | undefined, proximaAcao: string | null | undefined): string | null {
  const acao = proximaAcao?.trim();
  if (!acao) return null;
  const doChip = new Set(radicais(estagioRotulo ?? ""));
  const novos = radicais(acao).filter((r) => !doChip.has(r) && !GENERICAS.has(r));
  return novos.length === 0 ? null : acao;
}
