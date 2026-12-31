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
