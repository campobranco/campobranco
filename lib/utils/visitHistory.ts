// lib/utils/visitHistory.ts
// Recorte do histórico de visitas exibido no painel

export interface VisitHistoryViewer {
    uid?: string | null;
    role?: string | null;
    congregationId?: string | null;
    isElder: boolean;
    isServant: boolean;
}

/**
 * Filtros de igualdade da consulta em `visits`; null = não há o que consultar.
 * O histórico próprio vale pelo autor, em qualquer congregação: inclui as visitas
 * feitas ajudando outra, e continua visível para quem ficou sem vínculo.
 */
export function visitHistoryFilters(scope: 'mine' | 'all', viewer: VisitHistoryViewer): [string, string][] | null {
    const { uid, role, congregationId, isElder, isServant } = viewer;
    const ownOnly = scope === 'mine' || (role !== 'ADMIN' && !isElder && !isServant);

    if (ownOnly) return uid ? [['userId', uid]] : null;
    if (congregationId) return [['congregationId', congregationId]];
    return role === 'ADMIN' ? [] : null;
}
