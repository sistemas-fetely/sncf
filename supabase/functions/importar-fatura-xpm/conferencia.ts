export async function conferirImportacao(
  simulado: boolean,
  executar: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  avisos: string[],
): Promise<unknown> {
  if (simulado) return null;
  try {
    const { data, error } = await executar();
    if (error) throw new Error(error.message);
    return data;
  } catch (e) {
    avisos.push(`Conferência automática falhou: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
