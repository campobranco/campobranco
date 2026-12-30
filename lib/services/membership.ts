// lib/services/membership.ts
// Vínculo automático de quem trabalha num cartão com a congregação dona dele

import { deleteField, doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { isMasterEmail, resolveRole } from '../rbac';

/**
 * Vincula o publicador sem congregação à congregação dona do cartão.
 * Nunca sobrescreve vínculo existente. Quem entra, entra como publicador comum:
 * permissões que tenham sobrado do vínculo anterior saem junto (firestore.rules).
 * Retorna true quando o vínculo foi gravado.
 */
export async function linkToCardCongregation(userId: string, listId: string, congregationId: string): Promise<boolean> {
    const userRef = doc(db, 'users', userId);
    const user = (await getDoc(userRef)).data();
    // Só publicador é vinculado automaticamente; quem tem privilégio depende do administrador
    const role = resolveRole(user?.role, isMasterEmail(auth.currentUser?.email));
    if (!user || user.congregationId || role !== 'PUBLICADOR') return false;

    const congSnap = await getDoc(doc(db, 'congregations', congregationId));
    await updateDoc(userRef, {
        congregationId,
        circuitCode: congSnap.data()?.circuitCode || null,
        permissions: deleteField(),
        joinProof: { sharedListId: listId, at: serverTimestamp() }
    });
    return true;
}
