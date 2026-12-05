import type { OrfaoEntrada } from "@/hooks/financeiro/useConciliacaoOrfaos";

export function motivoOrfaoValido(classe: string, motivo: string) {
  return classe.length > 0 && motivo.trim().length >= 5;
}

export const normalizarPadraoOrfao = (padrao: string) => padrao.trim().toLocaleUpperCase("pt-BR");

export function padraoOrfaoValido(padrao: string) {
  const texto = normalizarPadraoOrfao(padrao);
  return texto.length >= 6 && (texto.match(/\p{L}/gu)?.length ?? 0) >= 4;
}

export function sugerirPadraoOrfao(descricao: string | null) {
  return normalizarPadraoOrfao((descricao ?? "")
    .replace(/\d[\d\s./,:-]*\d|\d/g, " ")
    .replace(/[./,:]+/g, " ")
    .replace(/\s+/g, " "));
}

export function filtrarOrfaos(linhas: OrfaoEntrada[], busca: string, conta: string) {
  const termo = busca.trim().toLocaleLowerCase("pt-BR");
  const numero = termo.replace(/[^\d]/g, "");
  return linhas.filter(o => {
    if (conta !== "todas" && o.conta !== conta) return false;
    if (!termo) return true;
    return (o.contraparte_nome ?? "").toLocaleLowerCase("pt-BR").includes(termo)
      || (!!numero && (o.contraparte_documento ?? "").replace(/\D/g, "").includes(numero))
      || [String(o.valor), Number(o.valor).toFixed(2).replace(".", ","), Number(o.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })]
        .some(v => v.includes(termo.replace(/^r\$\s*/, "")));
  });
}
/** Venda Safrapay só fica "pronta" com um único candidato exato; o resto vai para identificar. */
export function separarVendasSafrapay<T extends { n_candidatos: number }>(linhas: T[]) {
  return { prontas: linhas.filter(l => l.n_candidatos === 1), identificar: linhas.filter(l => l.n_candidatos !== 1) };
}
