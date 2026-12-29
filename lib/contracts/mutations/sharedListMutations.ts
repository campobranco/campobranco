import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';

// Atualiza o progresso calculado de um mapa compartilhado.
export async function updateSharedListProgressMutation(sharedListId: string, progress: number): Promise<void> {
    await updateDoc(doc(db, 'shared_lists', sharedListId), { progress });
}
