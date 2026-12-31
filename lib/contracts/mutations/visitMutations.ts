import { reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked, saveVisitMarks, assertVisitNotReturned, doNotVisitChange } from '@/lib/services/visits';
import { saveAddress } from '@/lib/services/addresses';
import { studentOff } from '@/lib/domain/addressMarks';
import { MutationResult } from './types';

export interface ReportVisitInput {
    sharedListId: string;
    congregationId: string;
    territoryId: string;
    addressId: string;
    status: string;
    notes?: string;
    visitDate?: any;
    userName?: string;
}

export interface DeleteVisitInput {
    addressId: string;
    sharedListId: string;
}

export async function reportVisitMutation(input: ReportVisitInput): Promise<MutationResult<{ markHeld?: boolean; studentHeld?: boolean }>> {
    if (!input.sharedListId || !input.addressId) {
        return { success: false, message: 'Dados inválidos para registrar a visita.' };
    }

    try {
        const { sharedListId, ...visitData } = input;
        const result = await reportVisit(sharedListId, visitData);
        if (!result.success) return { success: false, error: result.error };
        const held = result.studentHeld ? { studentHeld: true } : result.markHeld ? { markHeld: true } : null;
        return { success: true, ...(held ? { data: held } : {}) };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export async function deleteVisitMutation(input: DeleteVisitInput): Promise<MutationResult<{ markHeld: boolean }>> {
    if (!input.addressId || !input.sharedListId) {
        return { success: false, message: 'ID de endereço ou mapa não fornecidos.' };
    }

    try {
        const result = await deleteVisitByAddressAndShare(input.addressId, input.sharedListId);
        if (!result.success) return { success: false, error: result.error };
        return { success: true, ...(result.markHeld ? { data: { markHeld: true } } : {}) };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export async function saveVisitMarksMutation(input: {
    addressId: string;
    sharedListId: string;
    congregationId: string;
    isRevisiting?: boolean;
    publisherName: string;
    markStudent?: boolean;
}): Promise<MutationResult> {
    try {
        const { sharedListId: shareId, ...rest } = input;
        await saveVisitMarks({ ...rest, shareId });
        return { success: true };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

// ----------------------------------------------------
// Histórico de Visitas (Dashboard)
// ----------------------------------------------------

import { doc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export interface UpdateVisitHistoryInput {
    visitId: string;
    notes: string;
    status: string;
    publisherName?: string;
}

export async function updateVisitHistoryMutation(input: UpdateVisitHistoryInput): Promise<MutationResult> {
    if (!input.visitId) return { success: false, message: 'ID da visita obrigatório.' };

    try {
        const visitRef = doc(db, 'visits', input.visitId);
        await assertVisitNotReturned(input.visitId);
        const payload: Record<string, any> = {
            notes: input.notes,
            status: input.status,
            updatedAt: serverTimestamp()
        };
        // Data e horário são os do registro original; nome em branco mantém o registrado
        if (input.publisherName) {
            payload.publisherName = input.publisherName;
            payload.userName = input.publisherName;
        }
        const mark = await doNotVisitChange(input.visitId, input.status);
        if (mark) {
            const batch = writeBatch(db);
            batch.update(visitRef, payload);
            batch.update(mark.addressRef, mark.data);
            await batch.commit();
            await mark.syncCard();
        } else {
            await updateDoc(visitRef, payload);
        }
        return { success: true };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

export interface DeleteVisitHistoryInput {
    visitId: string;
}

export async function deleteVisitHistoryMutation(input: DeleteVisitHistoryInput): Promise<MutationResult> {
    if (!input.visitId) return { success: false, message: 'ID da visita obrigatório.' };

    try {
        const visitRef = doc(db, 'visits', input.visitId);
        await assertVisitNotReturned(input.visitId);
        const mark = await doNotVisitChange(input.visitId, null);
        if (mark) {
            const batch = writeBatch(db);
            batch.delete(visitRef);
            batch.update(mark.addressRef, mark.data);
            await batch.commit();
            await mark.syncCard();
        } else {
            await deleteDoc(visitRef);
        }
        return { success: true };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}

// ----------------------------------------------------
// Marcar Todos como Trabalhados (Devolução)
// ----------------------------------------------------

export interface MarkAllAsWorkedInput {
    shareId: string;
    userId: string;
    userName: string;
    territoryId?: string;
}

export async function markAllAsWorkedMutation(input: MarkAllAsWorkedInput): Promise<MutationResult> {
    if (!input.shareId || !input.userId) {
        return { success: false, message: 'Dados insuficientes para marcar endereços.' };
    }

    try {
        const result = await markAllAddressesAsWorked(input);
        if (!result.success) throw new Error(result.error || 'Erro ao marcar endereços');
        return { success: true, message: `${result.count} endereço(s) marcado(s) como trabalhado(s).` };
    } catch (error: any) {
        return { success: false, message: error.message };
    }
}


// ----------------------------------------------------
// "Não é mais estudante" (quem cuida dos territórios)
// ----------------------------------------------------

export async function removeStudentMutation(input: { addressId: string }): Promise<MutationResult> {
    const result = await saveAddress(input.addressId, studentOff());
    return result.success ? { success: true } : { success: false, error: result.error };
}
