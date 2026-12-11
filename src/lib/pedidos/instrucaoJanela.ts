// INSTRUCAO-EXPEDICAO-TODOS-CANAIS: leitura da janela (fn_pedido_instrucao_janela) e regras de exibição.
export interface JanelaInstrucao { editavel: boolean; motivo: string | null; xpm_aceito: boolean }

export const AVISO_XPM_INSTRUCAO = "Pedido já está na XPM — avisar a XPM";

/** Aviso só quando há instrução e a XPM já aceitou o pedido: a instrução nunca é reenviada sozinha. */
export function avisoXpmInstrucao(instrucao: string | null | undefined, janela: JanelaInstrucao | null | undefined): string | null {
  return janela?.xpm_aceito && instrucao?.trim() ? AVISO_XPM_INSTRUCAO : null;
}

/** Mapa pedido → instrução, só para quem tem texto (o ícone da lista some quando vazio). */
export function instrucoesPorPedido(linhas: { id: string; instrucao_expedicao: string | null }[]): Map<string, string> {
  return new Map(linhas.filter((l) => l.instrucao_expedicao?.trim()).map((l) => [l.id, l.instrucao_expedicao!.trim()]));
}

/** Corpo da ponte FOP: só envia a instrução quando veio com texto. */
export function instrucaoDaPonte(body: { instrucao_expedicao?: unknown }): string | null {
  return typeof body.instrucao_expedicao === "string" && body.instrucao_expedicao.trim() ? body.instrucao_expedicao.trim() : null;
}
