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
import { RETURNED_CARD_MESSAGE } from '../utils/returnedCard';
import { madeTheMark } from '../utils/doNotVisit';
import { DO_NOT_VISIT_BLOCKS_STUDENT, studentOn } from '../domain/addressMarks';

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

// Devolução de um território só (botão do cartão): o cartão segue ativo e a marca fica no
// snapshot do território, desfeita ao retomar
async function isTerritoryReturned(shareId: string, territoryId: string | undefined) {
    if (!territoryId) return false;
    const snaps = await getDocs(query(
        collection(db, 'shared_list_snapshots'),
        where('sharedListId', '==', shareId),
        where('itemId', '==', territoryId)
    ));
    return snaps.docs.some(d => d.data().data?.visitStatus === 'completed');
}

async function assertCardNotReturned(shareId: string, list: any, territoryId: string | undefined) {
    if (list.status !== 'completed' && !(await isTerritoryReturned(shareId, territoryId))) return;
    // Vale para todos, inclusive quem cuida dos territórios
    throw new Error(RETURNED_CARD_MESSAGE);
}

/**
 * Edição e exclusão pelo histórico: barra a visita do ciclo atual de um cartão ou território
 * devolvido enquanto o link vale. Depois disso, ou em ciclo anterior, nada muda.
 */
export async function assertVisitNotReturned(visitId: string) {
    const visit = await getDoc(doc(db, TABLE, visitId));
    const listId = visit.data()?.sharedListId;
    if (!listId) return;
    const list = (await getDoc(doc(db, 'shared_lists', listId))).data();
    if (!list) return;
    // Devolvido sem validade é registro antigo: não há link a retomar
    if (!list.expiresAt && list.status === 'completed') return;
    if (list.expiresAt && getVisitTimestampMs({ createdAt: list.expiresAt }) <= Date.now()) return;
    if (currentCycle([visit as { data: () => any }], list).length) {
        await assertCardNotReturned(listId, list, visit.data()?.territoryId);
    }
}

// null: não deu para ler, e sem saber se há "não visitar" o endereço não é reescrito
async function readAddress(addressId: string): Promise<Record<string, any> | null> {
    try {
        return (await getDoc(doc(db, 'addresses', addressId))).data() || {};
    } catch (err) {
        console.warn('[readAddress] Endereço não lido:', err);
        return null;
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

// "Não visitar" encerra a revisita
const endsRevisit = (address: Record<string, any> | null, status: string) =>
    status === 'doNotVisit' && address?.isRevisiting === true;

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
            const revisit = status === 'doNotVisit' && d.data().data?.isRevisiting === true;
            batch.update(d.ref, { 'data.visitStatus': status, ...(revisit ? { 'data.isRevisiting': false } : {}) });
        });
        await batch.commit();
    } catch (err) {
        console.warn('[syncSnapshotVisitStatus] Falha ao sincronizar status no snapshot:', err);
    }
}

/**
 * Edição (nextStatus) ou exclusão (null) pelo histórico: o que muda no "não visitar" do
 * endereço. Devolve null quando a marcação não é afetada.
 */
export async function doNotVisitChange(visitId: string, nextStatus: string | null) {
    const visit = (await getDoc(doc(db, TABLE, visitId))).data();
    if (!visit?.addressId) return null;
    const address = await readAddress(visit.addressId);
    // Sem leitura ou cadastro apagado
    if (!address?.congregationId) return null;

    const proof = visit.sharedListId ? { linkProof: linkProof(visit.sharedListId) } : {};
    let data: Record<string, any>;
    if (nextStatus !== 'doNotVisit' && madeTheMark(address, visitId, visit.status)) {
        data = nextStatus
            ? { visitStatus: nextStatus, doNotVisitVisitId: null, ...proof }
            : { visitStatus: null, doNotVisitVisitId: null, lastVisitedAt: null, lastVisitedBy: null, ...proof };
    } else if (nextStatus === 'doNotVisit' && visit.status !== 'doNotVisit' && address.visitStatus !== 'doNotVisit'
        // Estudante e "não visitar" não convivem: a visita muda, o endereço não
        && !address.isStudent) {
        data = {
            visitStatus: 'doNotVisit', doNotVisitVisitId: visitId, ...proof,
            ...(endsRevisit(address, 'doNotVisit') ? { isRevisiting: false, revisitingBy: null } : {}),
        };
    } else {
        return null;
    }

    return {
        addressRef: doc(db, 'addresses', visit.addressId),
        data,
        syncCard: async () => {
            if (data.visitStatus !== 'doNotVisit') {
                await clearDoNotVisitFromCards(visit.addressId, address.congregationId);
            }
            if (visit.sharedListId) {
                await syncSnapshotVisitStatus(visit.sharedListId, visit.addressId, data.visitStatus || 'none');
            }
        },
    };
}

// Marcação removida: os cartões que a copiaram deixam de mostrá-la
export async function clearDoNotVisitFromCards(addressId: string, congregationId: string) {
    try {
        const snaps = await getDocs(query(
            collection(db, 'shared_list_snapshots'),
            where('congregationId', '==', congregationId),
            where('itemId', '==', addressId)
        ));
        // Um a um: link vencido recusa a escrita e não pode impedir os demais
        await Promise.allSettled(snaps.docs
            .filter(d => d.data().data?.visitStatus === 'doNotVisit')
            .map(d => updateDoc(d.ref, { 'data.visitStatus': 'none' })));
    } catch (err) {
        console.warn('[clearDoNotVisitFromCards] Falha ao atualizar os cartões:', err);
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

/**
 * Da revisita para estudante, por qualquer membro da congregação: marca, desativa e tira a
 * revisita, no endereço e em todos os links que o mostram. Desfazer é de quem cuida dos
 * territórios (ver studentOff).
 */
export async function markStudentFromRevisit(params: { addressId: string; congregationId: string }): Promise<void> {
    const { addressId, congregationId } = params;
    const addressRef = doc(db, 'addresses', addressId);
    const address = (await getDoc(addressRef)).data();
    if (!address) throw new Error('Endereço não encontrado.');
    if (address.isStudent === true) return;
    if (address.visitStatus === 'doNotVisit') throw new Error(DO_NOT_VISIT_BLOCKS_STUDENT);
    if (address.isRevisiting !== true) throw new Error('Marque a revisita antes de marcar como estudante.');

    const snapshots = await getDocs(query(
        collection(db, 'shared_list_snapshots'),
        where('congregationId', '==', congregationId),
        where('itemId', '==', addressId)
    ));

    const mark = studentOn(new Date().toISOString());
    const batch = writeBatch(db);
    batch.update(addressRef, mark);
    snapshots.docs.forEach(d => batch.update(d.ref, {
        'data.isStudent': true,
        'data.isActive': false,
        'data.inactivatedAt': mark.inactivatedAt,
        'data.isRevisiting': false,
    }));
    await batch.commit();
}

/** O que a tela de visita grava além da visita: revisita e, a partir dela, estudante */
export async function saveVisitMarks(params: {
    addressId: string;
    shareId: string;
    congregationId: string;
    isRevisiting?: boolean;
    publisherName: string;
    markStudent?: boolean;
}): Promise<void> {
    const { addressId, shareId, congregationId, isRevisiting, publisherName, markStudent } = params;
    // Revisita marcada agora é gravada antes: é dela que o estudante parte
    if (isRevisiting !== undefined) {
        await setAddressRevisiting({ addressId, shareId, isRevisiting, publisherName });
    }
    if (markStudent) await markStudentFromRevisit({ addressId, congregationId });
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
        await assertCardNotReturned(shareId, list, visitData?.territoryId);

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
        const address = visitData.addressId ? await readAddress(visitData.addressId) : null;
        const addressText = address ? formatAddressText(address) : '';
        const written = addressText ? { addressText } : {};

        let docId: string;
        let previousStatus: string | undefined;
        // Data do último registro no endereço: ao editar, segue a da visita original
        let visitedAt = new Date().toISOString();
        if (visitData.addressId) {
            const existingQ = query(
                collection(db, TABLE),
                where('sharedListId', '==', shareId),
                where('addressId', '==', visitData.addressId)
            );
            const [existingDoc] = currentCycle((await getDocs(existingQ)).docs, list);
            if (existingDoc) {
                // Editar não muda quando a visita aconteceu, e sem nome informado o registrado fica
                const { createdAt: _ignoredCreatedAt, visitDate: _ignoredVisitDate, ...updateFields } = finalVisitData;
                if (!updateFields.publisherName) {
                    delete updateFields.publisherName;
                    delete updateFields.userName;
                }
                const original = existingDoc.data();
                const originalTime = getVisitTimestampMs({ createdAt: original.visitDate || original.createdAt });
                if (originalTime) visitedAt = new Date(originalTime).toISOString();
                await updateDoc(existingDoc.ref, {
                    ...updateFields,
                    ...(existingDoc.data().addressText ? {} : written),
                    updatedAt: serverTimestamp(),
                });
                docId = existingDoc.id;
                previousStatus = existingDoc.data().status;
            } else {
                const docRef = await addDoc(collection(db, TABLE), { ...finalVisitData, ...written, userId: uid });
                docId = docRef.id;
            }
        } else {
            const docRef = await addDoc(collection(db, TABLE), { ...finalVisitData, userId: uid });
            docId = docRef.id;
        }

        if (uid) await linkVisitor(uid, shareId, list.congregationId);

        // Atualiza ativamente o documento do endereço correspondente com o status.
        // "Não visitar" feito por outra visita fica como está.
        const marked = address?.visitStatus === 'doNotVisit';
        const markHeld = marked && !madeTheMark(address!, docId, previousStatus);
        // "Não visitar" num estudante fica só no histórico: tirar a marcação é de quem cuida
        const studentHeld = address?.isStudent === true && visitData.status === 'doNotVisit';
        if (visitData.addressId && !studentHeld) {
            if (address && !markHeld) {
                try {
                    await updateDoc(doc(db, 'addresses', visitData.addressId), {
                        visitStatus: visitData.status,
                        lastVisitedAt: visitedAt,
                        lastVisitedBy: uid,
                        notes: visitData.notes || '',
                        ...(visitData.status === 'doNotVisit' ? { doNotVisitVisitId: docId }
                            : marked ? { doNotVisitVisitId: null } : {}),
                        ...(endsRevisit(address, visitData.status) ? { isRevisiting: false, revisitingBy: null } : {}),
                        linkProof: linkProof(shareId)
                    });
                } catch (err) {
                    console.warn('Silent skip address update (permissions caching or timeout)', err);
                }
            }
            if (marked && !markHeld && visitData.status !== 'doNotVisit') {
                await clearDoNotVisitFromCards(visitData.addressId, list.congregationId);
            }
            await syncSnapshotVisitStatus(shareId, visitData.addressId, markHeld ? 'doNotVisit' : visitData.status);
        }

        return { success: true, id: docId, markHeld, studentHeld };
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
        const [visitDoc] = currentCycle((await getDocs(q)).docs, list);
        const address = await readAddress(addressId);
        await assertCardNotReturned(shareId, list, address?.territoryId || visitDoc?.data().territoryId);
        const marked = address?.visitStatus === 'doNotVisit';
        // Already deleted or not found
        if (!visitDoc) return { success: true, markHeld: marked };

        const markHeld = marked && !madeTheMark(address!, visitDoc.id, visitDoc.data().status);
        const batch = writeBatch(db);
        batch.delete(visitDoc.ref);

        // Também reverte o status de visita do endereço, salvo "não visitar" de outra origem
        if (address && !markHeld) {
            batch.update(doc(db, 'addresses', addressId), {
                visitStatus: null,
                lastVisitedAt: null,
                lastVisitedBy: null,
                ...(marked ? { doNotVisitVisitId: null } : {}),
                linkProof: linkProof(shareId)
            });
        }

        await batch.commit();
        if (marked && !markHeld) await clearDoNotVisitFromCards(addressId, list.congregationId);
        await syncSnapshotVisitStatus(shareId, addressId, markHeld ? 'doNotVisit' : 'none');

        return { success: true, markHeld };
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
        await assertCardNotReturned(shareId, listData, territoryId);

        // 2. Busca snapshots de endereço do shared list
        const snapshotsSnap = await getDocs(
            query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', shareId))
        );

        // No mapa inteiro, território já devolvido avulso fica de fora
        const returned = new Set<string>(territoryId || listData.status === 'completed' ? [] : snapshotsSnap.docs
            .map(d => d.data())
            .filter(data => data.type !== 'address' && data.data?.visitStatus === 'completed')
            .map(data => data.itemId));

        const activeAddresses = snapshotsSnap.docs
            .filter(d => {
                const data = d.data();
                if (data.type !== 'address') return false;
                const addrData = data.data || {};
                if (addrData.isActive === false) return false;
                if (addrData.visitStatus === 'doNotVisit') return false;
                if (territoryId && addrData.territoryId !== territoryId) return false;
                if (returned.has(addrData.territoryId)) return false;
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
            return !existing || !['contacted', 'doNotVisit'].includes(existing.status);
        });

        if (toMark.length === 0) return { success: true, count: 0 };

        // 5. Batch de operações (limite Firestore: 500 por batch)
        const visitDate = new Date().toISOString();
        const BATCH_LIMIT = 450;
        // As regras leem o snapshot de cada território do lote, e um lote tem limite de leituras
        const TERRITORY_LIMIT = 10;

        const chunks: (typeof toMark)[] = [];
        const inChunk = new Set<string>();
        for (const addr of [...toMark].sort((a, b) => String(a.territoryId).localeCompare(String(b.territoryId)))) {
            const territory = String(addr.territoryId);
            const full = !inChunk.has(territory) && inChunk.size === TERRITORY_LIMIT;
            if (!chunks.length || full || chunks[chunks.length - 1].length === BATCH_LIMIT) {
                chunks.push([]);
                inChunk.clear();
            }
            inChunk.add(territory);
            chunks[chunks.length - 1].push(addr);
        }

        for (const chunk of chunks) {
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

