// Marcações do endereço: "estudante", "revisitando" e "não visitar".
// Estudante fica desativado (fora das contagens), mas segue aceitando visitas. Revisitando
// continua ativo. Estudante exclui as outras duas, e revisitando não convive com "não visitar".

export type AddressMark = 'student' | 'revisiting' | 'doNotVisit';

export interface MarkState {
    student: boolean;
    revisiting: boolean;
    doNotVisit: boolean;
}

/** Marcar uma limpa as que não convivem com ela */
export function toggleMark(state: MarkState, mark: AddressMark, value: boolean): MarkState {
    if (!value) return { ...state, [mark]: false };
    return { student: false, revisiting: false, doNotVisit: false, [mark]: true };
}

export const studentOn = (now: string) => ({
    isStudent: true, isActive: false, inactivatedAt: now, isRevisiting: false, revisitingBy: null,
});

export const studentOff = () => ({ isStudent: false, isActive: true, inactivatedAt: null });

/**
 * O que o formulário de endereço grava de estudante e revisita. Sem marcação antes nem agora,
 * nada: o campo ausente continua ausente e o "ativo" segue o botão do formulário.
 */
export function formMarks(input: {
    previous?: { isStudent?: boolean; isRevisiting?: boolean; inactivatedAt?: string | null };
    student: boolean;
    revisiting: boolean;
    revisitingName: string;
    isActive: boolean;
    canCare: boolean;
    now: string;
}): Record<string, any> {
    const { previous, student, revisiting, canCare, now } = input;
    const name = input.revisitingName.trim();
    if (revisiting && !name) throw new Error('Informe o nome de quem está revisitando.');

    const patch: Record<string, any> = { isActive: input.isActive };
    if (revisiting || previous?.isRevisiting) {
        patch.isRevisiting = revisiting;
        patch.revisitingBy = revisiting ? name : null;
    }
    // Marcar e desmarcar estudante é de quem cuida dos territórios
    if (!canCare) return previous?.isStudent ? { ...patch, isActive: false } : patch;
    if (student) return { ...patch, ...studentOn((previous?.isStudent && previous.inactivatedAt) || now) };
    if (previous?.isStudent) return { ...patch, ...studentOff() };
    return patch;
}

// Tirar o "não visitar" é de quem cuida dos territórios: a transição não o limpa, recusa
export const DO_NOT_VISIT_BLOCKS_STUDENT =
    'Este endereço está como Não visitar. Só quem cuida dos territórios pode mudar isso, no cadastro do endereço.';

/**
 * O que a tela de visita avisa depois de gravar. `failure` é a mensagem do erro ao gravar as
 * marcações (null se deu certo): com falha nunca se afirma que o estudante foi marcado.
 */
export function marksFeedback(input: { visitSaved: boolean; markStudent: boolean; failure: string | null }) {
    const { visitSaved, markStudent, failure } = input;
    const failed = failure !== null;
    const success: 'student' | 'visit' | null =
        markStudent && !failed ? 'student' : visitSaved ? 'visit' : null;
    const error = !failed ? null
        : failure === DO_NOT_VISIT_BLOCKS_STUDENT ? 'student.blockedByDoNotVisit'
        : markStudent ? 'student.markError'
        : 'visitReport.revisitingSaveError';
    return { success, error };
}

/** Visita "não visitar" no histórico não se sobrepõe à marcação de estudante na tela */
export function studentSafeStatus<T extends string | undefined>(
    address: { isStudent?: boolean } | null | undefined, status: T
): T | 'none' {
    return address?.isStudent && status === 'doNotVisit' ? 'none' : status;
}

/**
 * Ao marcar estudante pela tela de visita, o resultado é opcional: só há visita a salvar se a
 * pessoa escolheu um resultado ou mudou as observações.
 */
export function savesVisit(input: {
    markStudent: boolean;
    status: string;
    initialStatus: string;
    observations: string;
    initialObservations: string;
}): boolean {
    if (!input.markStudent) return true;
    return !!input.status &&
        (input.status !== input.initialStatus || input.observations !== input.initialObservations);
}
