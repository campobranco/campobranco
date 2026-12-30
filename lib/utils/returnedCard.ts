// Cartão devolvido é trabalho acabado: para registrar ou mudar visita é preciso pegar o
// território de volta. Quem cuida dos territórios segue trabalhando (caresFor, firestore.rules).

export const RETURNED_CARD_MESSAGE =
    'Este território foi devolvido. Para registrar ou mudar visitas, é preciso pegá-lo de volta antes.';

// Servo, ancião e a permissão de mapas valem só na própria congregação. O SC vale no circuito
// dele (congregations.circuitCode), tenha entrado na congregação ou não; fora, é publicador.
export function caresForCongregation(
    user: { role?: string | null; congregationId?: string | null; circuitId?: string | null; canEditMaps?: boolean },
    congregationId: string | null | undefined,
    circuitCode?: string | null
): boolean {
    if (user.role === 'ADMIN') return true;
    if (user.role === 'SC' && !!user.circuitId && user.circuitId === circuitCode) return true;
    return !!congregationId && user.congregationId === congregationId &&
        (['SERVO', 'ANCIAO'].includes(user.role || '') || !!user.canEditMaps);
}
