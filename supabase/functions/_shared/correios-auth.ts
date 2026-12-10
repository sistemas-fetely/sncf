// Correios CWS credentials: Vault first (correios_id / correios_senha_api), env as reserve.
type VaultClient = {
  rpc(name: string, args: { p_name: string }): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export type CredenciaisCorreios = { id: string; senha: string; origem: "cofre" | "env" };

async function lerCofre(sb: VaultClient, nome: string): Promise<string> {
  try {
    const { data, error } = await sb.rpc("get_vault_secret", { p_name: nome });
    if (error) {
      console.warn(`[correios-auth] cofre ${nome}: ${error.message}`);
      return "";
    }
    return typeof data === "string" ? data.trim() : "";
  } catch (e) {
    console.warn(`[correios-auth] cofre ${nome}: ${(e as Error).message}`);
    return "";
  }
}

export async function credenciaisCorreios(sb: VaultClient): Promise<CredenciaisCorreios> {
  const [id, senha] = await Promise.all([lerCofre(sb, "correios_id"), lerCofre(sb, "correios_senha_api")]);
  if (id && senha) return { id, senha, origem: "cofre" };
  return {
    id: id || Deno.env.get("CORREIOS_ID") || "",
    senha: senha || Deno.env.get("CORREIOS_SENHA_API") || "",
    origem: "env",
  };
}

export async function basicCorreios(sb: VaultClient): Promise<string> {
  const { id, senha } = await credenciaisCorreios(sb);
  return btoa(`${id}:${senha}`);
}
