// VD-OBS-E-EXPECTATIVA: data que o vendedor informa como expectativa do cliente.
// Só informativa — nunca entra em meta, previsão ou prazo.

/** Hoje (YYYY-MM-DD) no fuso de São Paulo, o mesmo que o banco usa para recusar data passada. */
export function hojeSaoPaulo(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

const diaUtc = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(a, m - 1, d) / 86_400_000;
};

/** Dias de hoje até a expectativa (negativo = já passou). */
export function diasAteExpectativa(iso: string, hoje: string = hojeSaoPaulo()): number {
  return diaUtc(iso) - diaUtc(hoje);
}

export type TomExpectativa = "normal" | "atencao" | "erro";

/** Erro se já passou e não foi entregue; atenção se falta 1 dia ou menos; normal no resto ou se entregue. */
export function tomExpectativa(iso: string | null | undefined, entregue: boolean, hoje: string = hojeSaoPaulo()): TomExpectativa | null {
  if (!iso) return null;
  if (entregue) return "normal";
  const dias = diasAteExpectativa(iso, hoje);
  if (dias < 0) return "erro";
  if (dias <= 1) return "atencao";
  return "normal";
}

/** Na criação a data não pode ser passada. */
export function expectativaInvalidaNaCriacao(iso: string | null | undefined, hoje: string = hojeSaoPaulo()): boolean {
  return !!iso && diasAteExpectativa(iso, hoje) < 0;
}

export function fmtDataIso(iso: string | null | undefined, curta = false): string {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return curta ? `${d}/${m}` : `${d}/${m}/${a}`;
}
