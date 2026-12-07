export const LIMITE_PONTE_BYTES = 50 * 1048576;

/** Recusa parte acima do limite da ponte do Drive (Apps Script). */
export function checarParte(bytes: number, indice = 1): void {
  if (Number(bytes) > LIMITE_PONTE_BYTES) {
    const mb = (Number(bytes) / 1048576).toFixed(1).replace(".", ",");
    throw new Error(`Parte ${indice} tem ${mb} MB — acima do limite de 50 MB da ponte do Drive. Gere uma nova versão (partes de até 45 MB).`);
  }
}
