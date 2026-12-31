// Filtro "?circuit=XX-00" da lista de congregações. Só restringe o que o privilégio já mostra.

export function parseCircuitParam(value: string | null | undefined): string | null {
    return value && /^[A-Z]{2}-\d{2}$/.test(value) ? value : null;
}

export function visibleCongregations<T extends { circuitCode?: string | null }>(
    congregations: T[],
    scope: { isAdmin: boolean; isCircuitOverseer: boolean; userCircuitId?: string | null },
    circuit: string | null
): T[] {
    return congregations.filter(c =>
        (scope.isAdmin || (scope.isCircuitOverseer && !!scope.userCircuitId && c.circuitCode === scope.userCircuitId)) &&
        (!circuit || c.circuitCode === circuit)
    );
}

// Tipo da congregação segue exatamente o tipo do circuito: sem edição manual
// e sem assumir TRADITIONAL quando o circuito não tem categoria válida.
export type CongregationCategory = 'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE';

const LEGACY_CATEGORY_LABELS: Record<string, CongregationCategory> = {
    'tradicional': 'TRADITIONAL',
    'língua de sinais': 'SIGN_LANGUAGE',
    'sinais': 'SIGN_LANGUAGE',
    'ls': 'SIGN_LANGUAGE',
    'língua estrangeira': 'FOREIGN_LANGUAGE',
};

export function normalizeCongregationCategory(value: unknown): CongregationCategory | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === 'TRADITIONAL' || trimmed === 'SIGN_LANGUAGE' || trimmed === 'FOREIGN_LANGUAGE') {
        return trimmed;
    }
    return LEGACY_CATEGORY_LABELS[trimmed.toLowerCase()] ?? null;
}

// Categoria que a congregação mostra e salva: a do circuito dela, ou null
// (campo vazio / erro na submissão) se o circuito não tiver categoria válida.
export function categoryForCircuitCode(
    circuits: { code: string; category?: string | null }[],
    circuitCode: string | null | undefined
): CongregationCategory | null {
    if (!circuitCode) return null;
    const circuit = circuits.find(c => c.code === circuitCode);
    return normalizeCongregationCategory(circuit?.category);
}
