/**
 * Cartão liberado por quem excluiu a conta e ainda sem novo responsável: a designação já está no
 * registro `releasedFrom`, então o cartão em aberto não vira uma segunda linha, sem nome, na S-13.
 */
export function withoutReleasedOpenCards<T extends Record<string, any>>(lists: T[]): T[] {
    // O prazo de criação distingue este ciclo de um link gerado depois no mesmo documento
    const key = (id: string, createdAt: any) =>
        `${id}|${createdAt?.toMillis?.() ?? createdAt?.seconds ?? createdAt ?? ''}`;
    const released = new Set(
        lists.filter(l => l.releasedFrom).map(l => key(l.releasedFrom, l.createdAt))
    );
    return lists.filter(l =>
        l.assignedName || l.assignedTo || l.returnedAt || !released.has(key(l.id as string, l.createdAt))
    );
}
