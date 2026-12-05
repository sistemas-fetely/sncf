// VD-OBS-E-EXPECTATIVA: valida data_expectativa_cliente vinda do FOP (YYYY-MM-DD, opcional).
// A data é só informativa; a regra de "não pode ser passada na criação" vive no banco.
export type ExpectativaParse =
  | { ok: true; informado: boolean; valor: string | null }
  | { ok: false; erro: string };

export function lerDataExpectativa(body: Record<string, unknown> | null | undefined): ExpectativaParse {
  if (!body || !Object.prototype.hasOwnProperty.call(body, "data_expectativa_cliente")) {
    return { ok: true, informado: false, valor: null };
  }
  const v = body.data_expectativa_cliente;
  if (v === null || v === "") return { ok: true, informado: true, valor: null };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return { ok: false, erro: "data_expectativa_cliente deve estar no formato YYYY-MM-DD." };
  }
  const [a, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { ok: false, erro: `data_expectativa_cliente inválida: ${v}.` };
  }
  return { ok: true, informado: true, valor: v };
}
