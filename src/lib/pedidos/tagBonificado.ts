// TAG-BONIFICADO-POR-NATUREZA: natureza vem de motivos_concessao.natureza (banco); aqui só o visual.
export type NaturezaBonificacao = "marketing" | "garantia" | "erro_interno";
export interface InfoBonificacao { natureza: string | null; motivo_nome: string | null }

const MAPA: Record<NaturezaBonificacao, { rotulo: string; classe: string }> = {
  marketing: { rotulo: "Bonificado · Marketing", classe: "border-bonif-marketing/40 bg-bonif-marketing/10 text-bonif-marketing" },
  garantia: { rotulo: "Bonificado · Garantia", classe: "border-bonif-garantia/40 bg-bonif-garantia/10 text-bonif-garantia" },
  erro_interno: { rotulo: "Bonificado · Erro interno", classe: "border-destructive/40 bg-destructive/10 text-destructive" },
};
const NEUTRO = { rotulo: "Bonificado", classe: "border-info/40 bg-info/10 text-info" };

/** Sem concessão registrada (ou natureza desconhecida): tag neutra, nunca natureza inventada. */
export function tagBonificado(info: InfoBonificacao | null | undefined) {
  const m = info?.natureza ? MAPA[info.natureza as NaturezaBonificacao] : undefined;
  return { ...(m ?? NEUTRO), natureza: m ? (info!.natureza as NaturezaBonificacao) : null, motivo: m ? info?.motivo_nome ?? null : null };
}
