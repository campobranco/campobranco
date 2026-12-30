/**
 * Garante o token de convite da congregação: reutiliza o existente ou gera um novo
 * para quem pode convidar (servo, ancião, SC, ADMIN ou permissão members.invite /
 * members.manage), sem depender de ancião ou ADMIN gerar antes.
 */
export async function ensureCongregationInviteToken(params: {
    canInvite: boolean;
    findExistingToken: () => Promise<string | undefined>;
    createToken: (token: string) => Promise<void>;
    generateToken?: () => string;
}): Promise<string | null> {
    const existing = await params.findExistingToken();
    if (existing) return existing;
    if (!params.canInvite) return null;

    const generated = (params.generateToken ?? (() => crypto.randomUUID()))();
    await params.createToken(generated);
    return generated;
}
