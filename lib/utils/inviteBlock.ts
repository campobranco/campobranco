/**
 * Explica por que um convite não pode ser aceito, antes de tentar gravar.
 * Espelha as regras de autoedição de `users` no firestore.rules.
 * Retorna null quando o convite pode ser aceito.
 */
export function getInviteBlockReason(
    userData: { role?: string; congregationId?: string | null } | null,
    targetCongregationId: string,
    targetName: string
): string | null {
    if (!userData || userData.congregationId === targetCongregationId) return null;

    const role = userData.role || 'PUBLICADOR';

    // Privilégio efetivo: ADMIN aqui é só o master (resolveRole)
    if (role === 'ADMIN') {
        return 'Sua conta é de administrador, e aceitar o convite removeria esse acesso, deixando a conta como publicador. Para acessar esta congregação, entre por Administração > Congregações.';
    }
    if (role === 'SC') {
        return 'Sua conta é de superintendente de circuito, que não entra por convite. Use a busca de congregações no seu painel. Se esta congregação não aparecer, peça ao administrador do sistema para conferir o seu circuito.';
    }
    if (role !== 'PUBLICADOR') {
        const label = role === 'ANCIAO' ? 'superintendente de serviço' : 'servo de territórios';
        return `Sua conta tem o privilégio de ${label}, e por segurança quem tem privilégio não entra por convite. Peça ao administrador do sistema para vincular sua conta à congregação ${targetName}.`;
    }
    if (userData.congregationId) {
        return 'Sua conta já está vinculada a outra congregação. Peça ao superintendente de serviço de lá para remover você e depois abra este link novamente.';
    }
    return null;
}
