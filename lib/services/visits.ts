// lib/services/visits.ts
// Serviço de cliente para gestão de visitas (relatórios de campo)
// Substitui as APIs /api/visits/* para compatibilidade com plano Spark

import { 
    collection, 
    doc, 
    addDoc, 
    getDoc, 
    getDocs, 
    updateDoc, 
    deleteDoc, 
    query, 
    where,
    serverTimestamp,
    writeBatch
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { linkToCardCongregation } from './membership';
import { getVisitTimestampMs } from './shared_lists';
import { formatAddressText } from '@/lib/domain/addressText';
import { isMasterEmail, resolveRole } from '../rbac';
import { caresForCongregation, RETURNED_CARD_MESSAGE } from '../utils/returnedCard';

const TABLE = 'visits';

// Prova, para as regras, de qual link a escrita no endereço está vindo
const linkProof = (listId: string) => ({ listId, at: serverTimestamp() });

// O cartão é reaproveitado (mesmo ID) a cada designação: só a visita do ciclo atual é
// alterada; a de ciclo anterior continua no histórico de quem a fez.
function currentCycle<T extends { data: () => any }>(visitDocs: T[], list: any): T[] {
    const start = getVisitTimestampMs({ createdAt: list.assignedAt || list.createdAt });
    return visitDocs.filter(d => {
        const time = getVisitTimestampMs({ createdAt: d.data().createdAt });
        return !start || !time || time >= start - 5000;
    });
}

async function assertCardNotReturned(list: any) {
    if (list.status !== 'completed') return;
    const uid = auth.currentUser?.uid;
    const user = uid ? (await getDoc(doc(db, 'users', uid))).data() : undefined;
    const role = resolveRole(user?.role, isMasterEmail(auth.currentUser?.email));
    // Formato agrupado ou o antigo, plano
    const canEditMaps = !!(user?.permissions?.maps?.edit ?? user?.permissions?.mapsEdit);
    // O circuito do cartão só interessa ao SC
    const circuitCode = role === 'SC' && list.congregationId
        ? (await getDoc(doc(db, 'congregations', list.congregationId))).data()?.circuitCode
        : null;
    const viewer = { role, congregationId: user?.congregationId, circuitId: user?.circuitId, canEditMaps };
    if (!caresForCongregation(viewer, list.congregationId, circuitCode)) {
        throw new Error(RETURNED_CARD_MESSAGE);
    }
}

/**
 * Edição e exclusão pelo histórico: barra a visita do ciclo atual de um cartão devolvido
 * enquanto correm as 24h. Depois delas, ou em ciclo anterior, nada muda.
 */
export async function assertVisitNotReturned(visitId: string) {
    const visit = await getDoc(doc(db, TABLE, visitId));
    const listId = visit.data()?.sharedListId;
    if (!listId) return;
    const list = (await getDoc(doc(db, 'shared_lists', listId))).data();
    if (!list?.expiresAt || getVisitTimestampMs({ createdAt: list.expiresAt }) <= Date.now()) return;
    if (currentCycle([visit as { data: () => any }], list).length) await assertCardNotReturned(list);
}

// Endereço escrito na visita: apagar o cadastro depois não pode quebrar relatório nem histórico
async function readAddressText(addressId: string): Promise<string> {
    try {
        return formatAddressText((await getDoc(doc(db, 'addresses', addressId))).data());
    } catch (err) {
        console.warn('[readAddressText] Endereço não lido:', err);
        return '';
    }
}

// Registrar visita pelo link vincula quem está sem congregação. A visita já foi salva:
// falha no vínculo não a desfaz, e a próxima visita tenta de novo.
async function linkVisitor(userId: string, shareId: string, congregationId: string) {
    try {
        await linkToCardCongregation(userId, shareId, congregationId);
    } catch (err) {
        console.warn('[linkVisitor] Falha ao vincular à congregação do cartão:', err);
    }
}

async function syncSnapshotVisitStatus(shareId: string, addressId: string, status: string) {
    try {
        const snapQuery = query(
            collection(db, 'shared_list_snapshots'),
            where('sharedListId', '==', shareId),
            where('itemId', '==', addressId)
        );
        const snapDocs = await getDocs(snapQuery);
        if (snapDocs.empty) return;

        const batch = writeBatch(db);
        snapDocs.docs.forEach((d) => {
            batch.update(d.ref, { 'data.visitStatus': status });
        });
        await batch.commit();
    } catch (err) {
        console.warn('[syncSnapshotVisitStatus] Falha ao sincronizar status no snapshot:', err);
    }
}

/**
 * Marca ou desmarca um endereço como "revisitando". A marca é permanente (não
 * zera no novo ciclo). O nome fica só no endereço (leitura autenticada); o
 * snapshot, de leitura pública, recebe apenas o indicador.
 */
export async function setAddressRevisiting(params: {
    addressId: string;
    shareId: string;
    isRevisiting: boolean;
    publisherName: string;
}): Promise<void> {
    const { addressId, shareId, isRevisiting } = params;
    const publisherName = params.publisherName.trim();
    if (isRevisiting && !publisherName) {
        throw new Error('Informe o nome de quem está revisitando.');
    }

    const snapshots = await getDocs(query(
        collection(db, 'shared_list_snapshots'),
        where('sharedListId', '==', shareId),
        where('itemId', '==', addressId)
    ));

    const batch = writeBatch(db);
    batch.update(doc(db, 'addresses', addressId), {
        isRevisiting,
        revisitingBy: isRevisiting ? publisherName : null
    });
    snapshots.docs.forEach(d => batch.update(d.ref, { 'data.isRevisiting': isRevisiting }));
    await batch.commit();
}

export async function reportVisit(shareId: string, visitData: any) {
    try {
        // 1. Verifica se a lista compartilhada existe e não está expirada
        // Nota: Em um ambiente estático, o cliente faz essa verificação.
        // As regras do Firestore devem reforçar isso.
        const listSnap = await getDoc(doc(db, 'shared_lists', shareId));
        
        if (!listSnap.exists()) {
            throw new Error('Link de compartilhamento inválido');
        }

        const list = listSnap.data()!;
        if (list.status === 'archived') {
            throw new Error('Link expirado');
        }
        if (list.expiresAt) {
            const expiresDate = list.expiresAt.toDate();
            if (new Date() > expiresDate) {
                throw new Error('Link expirado');
            }
        }
        await assertCardNotReturned(list);

        // 2. Insere a visita vinculada à congregação da lista
        // Extrai tagsSnapshot para não persistir dados sensíveis e sanitiza valores undefined
        const { tagsSnapshot: _ignoredTags, ...cleanVisitData } = visitData || {};
        const finalVisitData: Record<string, any> = {
            ...cleanVisitData,
            publisherName: cleanVisitData.userName || cleanVisitData.publisherName || null,
            sharedListId: shareId,
            congregationId: list.congregationId,
            createdAt: serverTimestamp(),
        };

        // Remove explicitamente quaisquer chaves com valor undefined para evitar erro do Firestore
        Object.keys(finalVisitData).forEach(key => {
            if (finalVisitData[key] === undefined) {
                delete finalVisitData[key];
            }
        });

        // Autor: quem criou. A edição por outra pessoa do mesmo link não o substitui.
        const uid = auth.currentUser?.uid ?? null;
        delete finalVisitData.userId;
        // O texto do endereço vem do cadastro, nunca de quem chama, e vale o do primeiro registro
        delete finalVisitData.addressText;
        const addressText = visitData.addressId ? await readAddressText(visitData.addressId) : '';
        const written = addressText ? { addressText } : {};

        let docId: string;
        if (visitData.addressId) {
            const existingQ = query(
                collection(db, TABLE),
                where('sharedListId', '==', shareId),
                where('addressId', '==', visitData.addressId)
            );
            const [existingDoc] = currentCycle((await getDocs(existingQ)).docs, list);
            if (existingDoc) {
                const { createdAt: _ignoredCreatedAt, ...updateFields } = finalVisitData;
                await updateDoc(existingDoc.ref, {
                    ...updateFields,
                    ...(existingDoc.data().addressText ? {} : written),
                    updatedAt: serverTimestamp(),
                });
                docId = existingDoc.id;
            } else {
                const docRef = await addDoc(collection(db, TABLE), { ...finalVisitData, ...written, userId: uid });
                docId = docRef.id;
            }
        } else {
            const docRef = await addDoc(collection(db, TABLE), { ...finalVisitData, userId: uid });
            docId = docRef.id;
        }

        if (uid) await linkVisitor(uid, shareId, list.congregationId);

        // Atualiza ativamente o documento do endereço correspondente com o status
        if (visitData.addressId) {
            try {
                await updateDoc(doc(db, 'addresses', visitData.addressId), {
                    visitStatus: visitData.status,
                    lastVisitedAt: new Date().toISOString(),
                    lastVisitedBy: uid,
                    notes: visitData.notes || '',
                    linkProof: linkProof(shareId)
                });
            } catch (err) {
                console.warn('Silent skip address update (permissions caching or timeout)', err);
            }
            await syncSnapshotVisitStatus(shareId, visitData.addressId, visitData.status);
        }

        return { success: true, id: docId };
    } catch (error: any) {
        console.error('Error reporting visit:', error);
        return { success: false, error: error.message };
    }
}

export async function deleteVisit(id: string) {
    try {
        await deleteDoc(doc(db, TABLE, id));
        return { success: true };
    } catch (error: any) {
        console.error('Error deleting visit:', error);
        return { success: false, error: error.message };
    }
}

export async function deleteVisitByAddressAndShare(addressId: string, shareId: string) {
    try {
        const q = query(
            collection(db, TABLE),
            where('addressId', '==', addressId),
            where('sharedListId', '==', shareId)
        );
        const list = (await getDoc(doc(db, 'shared_lists', shareId))).data() || {};
        await assertCardNotReturned(list);
        const [visitDoc] = currentCycle((await getDocs(q)).docs, list);
        if (!visitDoc) return { success: true }; // Already deleted or not found

        const batch = writeBatch(db);
        batch.delete(visitDoc.ref);

        // Também reverte o status de visita do endereço
        try {
            batch.update(doc(db, 'addresses', addressId), {
                visitStatus: null,
                lastVisitedAt: null,
                lastVisitedBy: null,
                linkProof: linkProof(shareId)
            });
        } catch (err) {
            console.warn('Silent skip address reset', err);
        }

        await batch.commit();
        await syncSnapshotVisitStatus(shareId, addressId, 'none');

        return { success: true };
    } catch (error: any) {
        console.error('Error deleting visit by address and share:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Marca todos os endereços não trabalhados como 'contacted' em lote.
 * Usado quando o usuário confirma "Todas as ruas foram trabalhadas" ao devolver o mapa.
 * 
 * - Busca snapshots de endereço do shared list
 * - Identifica quais ainda não possuem visita 'contacted'
 * - Cria/atualiza visitas em batch (Firestore writeBatch)
 * - Exclui endereços inativos e 'doNotVisit' do batch
 */
export async function markAllAddressesAsWorked(params: {
    shareId: string;
    userId: string;
    userName: string;
    territoryId?: string;
}): Promise<{ success: boolean; count: number; error?: string }> {
    try {
        const { shareId, userId, userName, territoryId } = params;

        // 1. Busca dados do shared list para congregationId
        const listSnap = await getDoc(doc(db, 'shared_lists', shareId));
        if (!listSnap.exists()) throw new Error('Lista não encontrada');
        const listData = listSnap.data()!;
        await assertCardNotReturned(listData);

        // 2. Busca snapshots de endereço do shared list
        const snapshotsSnap = await getDocs(
            query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', shareId))
        );

        const activeAddresses = snapshotsSnap.docs
            .filter(d => {
                const data = d.data();
                if (data.type !== 'address') return false;
                const addrData = data.data || {};
                if (addrData.isActive === false) return false;
                if (addrData.visitStatus === 'doNotVisit') return false;
                if (territoryId && addrData.territoryId !== territoryId) return false;
                return true;
            })
            .map(d => {
                const data = d.data();
                const addressText = formatAddressText(data.data);
                return { id: data.itemId, territoryId: (data.data || {}).territoryId, written: addressText ? { addressText } : {} };
            });

        if (activeAddresses.length === 0) return { success: true, count: 0 };

        // 3. Busca visitas existentes para este shared list
        const visitsSnap = await getDocs(
            query(collection(db, TABLE), where('sharedListId', '==', shareId))
        );
        const visitsByAddress = new Map<string, { ref: any; status: string; addressText?: string }>();
        currentCycle(visitsSnap.docs, listData).forEach(d => {
            const data = d.data();
            visitsByAddress.set(data.addressId, { ref: d.ref, status: data.status, addressText: data.addressText });
        });

        // 4. Filtra endereços que precisam ser marcados
        const toMark = activeAddresses.filter(addr => {
            const existing = visitsByAddress.get(addr.id);
            return !existing || existing.status !== 'contacted';
        });

        if (toMark.length === 0) return { success: true, count: 0 };

        // 5. Batch de operações (limite Firestore: 500 por batch)
        const visitDate = new Date().toISOString();
        const BATCH_LIMIT = 450;

        for (let i = 0; i < toMark.length; i += BATCH_LIMIT) {
            const chunk = toMark.slice(i, i + BATCH_LIMIT);
            const batchOp = writeBatch(db);

            for (const addr of chunk) {
                const existing = visitsByAddress.get(addr.id);

                if (existing) {
                    // Atualiza visita existente (ex: 'partial' → 'contacted')
                    batchOp.update(existing.ref, {
                        status: 'contacted',
                        notes: 'Marcado automaticamente na devolução',
                        ...(existing.addressText ? {} : addr.written),
                        updatedAt: serverTimestamp()
                    });
                } else {
                    // Cria nova visita
                    const visitRef = doc(collection(db, TABLE));
                    batchOp.set(visitRef, {
                        addressId: addr.id,
                        ...addr.written,
                        territoryId: addr.territoryId || territoryId,
                        userId,
                        userName,
                        publisherName: userName,
                        status: 'contacted',
                        notes: 'Marcado automaticamente na devolução',
                        visitDate,
                        sharedListId: shareId,
                        congregationId: listData.congregationId,
                        createdAt: serverTimestamp()
                    });
                }

                const matchingSnaps = snapshotsSnap.docs.filter((d) => (d.data() as any)?.itemId === addr.id);
                matchingSnaps.forEach((snapDoc) => {
                    batchOp.update(snapDoc.ref, { 'data.visitStatus': 'contacted' });
                });
            }

            await batchOp.commit();
        }

        await linkVisitor(userId, shareId, listData.congregationId);

        return { success: true, count: toMark.length };
    } catch (error: any) {
        console.error('Error marking all addresses as worked:', error);
        return { success: false, count: 0, error: error.message };
    }
}

