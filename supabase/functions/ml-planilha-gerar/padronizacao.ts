// Padronização pela planilha de Condições gerais: DESCRIPTION pela regra única do catálogo
// (_shared/ml/descricao.ts) e LOCAL_PICKUP = "Não aceito", só onde o valor atual difere.
// Descrição só troca quando o produto tem descricao_produto: o texto padrão montado dos campos
// nunca sobrescreve a descrição que já está no ML.
import { descricaoMl, mesmaDescricao, type ProdutoDescricao } from "../_shared/ml/descricao.ts";
import { RETIRADA_NAO_ACEITA, type Alteracao } from "./celulas.ts";

export interface LinhaAnuncio { mlb: string; linha: number; sku: string | null }
export interface Planejado { alteracoes: Alteracao[]; contagem: { anuncios: number; descricao: number; descricao_igual: number; sem_catalogo: number; sem_produto: number; retirada: number; retirada_igual: number };
  exemplos: { mlb: string; sku: string; antes: string | null; depois: string; original: string }[] }

export function planejarPadronizacao(linhas: LinhaAnuncio[], produtos: Map<string, ProdutoDescricao>, atuais: Map<string, Record<string, string | null>>,
  op: { descricao: boolean; retirada: boolean }): Planejado {
  const c = { anuncios: linhas.length, descricao: 0, descricao_igual: 0, sem_catalogo: 0, sem_produto: 0, retirada: 0, retirada_igual: 0 };
  const alteracoes: Alteracao[] = []; const exemplos: Planejado["exemplos"] = [];
  for (const l of linhas) {
    const atual = atuais.get(l.mlb) ?? {};
    if (op.descricao) {
      const p = l.sku ? produtos.get(l.sku) : undefined;
      if (!p) c.sem_produto++;
      else {
        const d = descricaoMl(p);
        if (d.origem !== "catalogo") c.sem_catalogo++;
        else if (mesmaDescricao(atual.DESCRIPTION, d.texto)) c.descricao_igual++;
        else { c.descricao++; alteracoes.push({ mlb: l.mlb, campo: "DESCRIPTION", valor: d.texto, linha: l.linha }); exemplos.push({ mlb: l.mlb, sku: l.sku!, antes: atual.DESCRIPTION ?? null, depois: d.texto, original: p.descricao_produto!.trim() }); }
      }
    }
    if (op.retirada) {
      if ((atual.LOCAL_PICKUP ?? "").trim() === RETIRADA_NAO_ACEITA) c.retirada_igual++;
      else { c.retirada++; alteracoes.push({ mlb: l.mlb, campo: "LOCAL_PICKUP", valor: RETIRADA_NAO_ACEITA, linha: l.linha }); }
    }
  }
  return { alteracoes, contagem: c, exemplos };
}
