// Seleção em cascata dos Relatórios (visão master/SC): primeiro o circuito,
// depois a congregação, filtrada pelo circuito escolhido.

export interface CascadeCongregation {
    id: string;
    name: string;
    circuitCode?: string;
}

/** Códigos de circuito presentes na lista, ordenados; '' = sem circuito. */
export function circuitOptions(congregations: CascadeCongregation[]): string[] {
    const codes = Array.from(new Set(congregations.map(c => c.circuitCode || '')));
    return codes.sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
}

/** Congregações do circuito escolhido; sem circuito escolhido, nenhuma. */
export function congregationsOfCircuit<T extends CascadeCongregation>(
    congregations: T[],
    circuit: string | null
): T[] {
    if (circuit === null) return [];
    return congregations.filter(c => (c.circuitCode || '') === circuit);
}

/**
 * Circuito inicial: o da congregação já selecionada/vinculada; para SC, o
 * próprio circuito; senão null (master escolhe antes da congregação).
 */
export function initialCircuit(
    congregations: CascadeCongregation[],
    selectedCongregationId: string | null,
    userCircuitId?: string | null
): string | null {
    const selected = congregations.find(c => c.id === selectedCongregationId);
    if (selected) return selected.circuitCode || '';
    return userCircuitId || null;
}

/** Ao trocar de circuito, a congregação só fica se pertencer ao novo circuito. */
export function congregationAfterCircuitChange(
    congregations: CascadeCongregation[],
    circuit: string,
    selectedCongregationId: string | null
): string | null {
    const selected = congregations.find(c => c.id === selectedCongregationId);
    return selected && (selected.circuitCode || '') === circuit ? selected.id : null;
}
