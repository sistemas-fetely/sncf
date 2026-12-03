/**
 * Rateio do valor de uma corrida entre pedidos, em centavos, pelo maior resto.
 * Espelho exato de `fn_corrida_ratear` no banco (a gravação usa a função do banco;
 * aqui serve só para mostrar a prévia). Soma sempre igual ao total.
 */
export function ratearPorPeso(total: number, pesos: number[]): number[] {
  const n = pesos.length;
  if (n === 0) return [];
  const t = Math.round(total * 100);
  const limpos = pesos.map((p) => (Number.isFinite(p) && p > 0 ? p : 0));
  let s = limpos.reduce((a, b) => a + b, 0);
  const w = s > 0 ? limpos : limpos.map(() => 1);
  if (s <= 0) s = n;
  const exatos = w.map((x) => (t * x) / s);
  const base = exatos.map((x) => Math.floor(x));
  let falta = t - base.reduce((a, b) => a + b, 0);
  const ordem = exatos.map((x, i) => ({ i, r: x - base[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of ordem) {
    if (falta <= 0) break;
    base[i] += 1;
    falta -= 1;
  }
  return base.map((c) => c / 100);
}
