import { 
    collection, 
    doc, 
    getDoc, 
    getDocs, 
    query, 
    where, 
    serverTimestamp,
    writeBatch,
    updateDoc,
    increment
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { logActivity } from '@/lib/services/audit_logs';
import { sanitizeUrl } from '@/lib/validation';
import { formatAddressText } from '@/lib/domain/addressText';
import { studentOff, studentOn } from '@/lib/domain/addressMarks';

const TABLE = 'addresses';

// O link reflete a marcação, sem o nome de quem revisita (o snapshot é lido sem login)
const MARK_SNAPSHOT_FIELDS = ['isActive', 'isStudent', 'isRevisiting', 'inactivatedAt'] as const;

/**
 * Só uma das três marcações sai daqui, mesmo com entrada contraditória. Estudante vence. Entre
 * "não visitar" e revisita vence a que é nova em relação ao gravado; empatadas, "não visitar",
 * que é pedido do morador.
 */
function exclusiveMarks(data: any, old: any) {
    const wasMarked = old.visitStatus === 'doNotVisit';
    // Tira o "não visitar" que veio na gravação e, se havia um gravado, o desfaz
    const withoutDoNotVisit = (input: any) => {
        if (input.visitStatus !== 'doNotVisit' && !wasMarked) return input;
        const { visitStatus: _status, doNotVisitVisitId: _visit, ...rest } = input;
        return wasMarked ? { ...rest, visitStatus: 'none', doNotVisitVisitId: null } : rest;
    };

    if (data.isStudent === true) {
        const since = data.inactivatedAt || (old.isStudent && old.inactivatedAt) || new Date().toISOString();
        return withoutDoNotVisit({ ...data, ...studentOn(since) });
    }

    const leaveStudent = old.isStudent === true ? studentOff() : {};
    const marksDoNotVisit = data.visitStatus === 'doNotVisit';
    const marksRevisit = data.isRevisiting === true;
    const revisitWins = marksRevisit && (!marksDoNotVisit || (wasMarked && old.isRevisiting !== true));

    if (revisitWins) return withoutDoNotVisit({ ...data, ...leaveStudent });
    if (marksDoNotVisit && (marksRevisit || !wasMarked)) {
        return {
            ...data,
            ...leaveStudent,
            ...(marksRevisit || old.isRevisiting === true ? { isRevisiting: false, revisitingBy: null } : {}),
        };
    }
    // Reativar o endereço de um estudante é tirar a marcação
    if (old.isStudent === true && data.isActive === true) return { ...data, ...studentOff() };
    return data;
}

/** Links já ativos refletem as marcações feitas no cadastro */
async function syncSnapshotMarks(id: string, congregationId: string, data: any, old: any) {
    const payload: Record<string, any> = {};
    MARK_SNAPSHOT_FIELDS.forEach((field) => {
        if (data[field] !== undefined) payload[`data.${field}`] = data[field];
    });
    if (data.visitStatus === 'doNotVisit' || (old.visitStatus === 'doNotVisit' && data.visitStatus === 'none')) {
        payload['data.visitStatus'] = data.visitStatus;
    }
    if (Object.keys(payload).length === 0) return;
    try {
        const snaps = await getDocs(query(
            collection(db, 'shared_list_snapshots'),
            where('congregationId', '==', congregationId),
            where('itemId', '==', id)
        ));
        if (snaps.empty) return;
        const batch = writeBatch(db);
        snaps.docs.forEach((s) => batch.update(s.ref, payload));
        await batch.commit();
    } catch (err) {
        console.warn('[saveAddress] Falha ao sincronizar marcações no snapshot:', err);
    }
}

export async function getAddresses(congregationId: string, cityId?: string | null, territoryId?: string | null) {
    try {
        let q = query(
            collection(db, TABLE),
            where('congregationId', '==', congregationId)
        );

        if (cityId) {
            q = query(q, where('cityId', '==', cityId));
        }

        if (territoryId) {
            q = query(q, where('territoryId', '==', territoryId));
        }

        const snapshot = await getDocs(q);
        const addresses = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

        return { success: true, addresses };
    } catch (error: any) {
        console.error('Error fetching addresses:', error);
        return { success: false, error: error.message };
    }
}

export const VALID_VISIT_STATUSES = ['none', 'contacted', 'partial', 'notContacted', 'moved', 'doNotVisit', 'contested'] as const;

export async function saveAddress(id: string | null, data: any) {
    try {
        if (!id) {
            if (!data.street || !String(data.street).trim()) {
                throw new Error('street (Logradouro/Rua) do endereço é obrigatório.');
            }
            if (!data.congregationId || !String(data.congregationId).trim()) {
                throw new Error('congregationId é obrigatório para o endereço.');
            }
        } else {
            if (data.street !== undefined && !String(data.street).trim()) {
                throw new Error('street (Logradouro/Rua) do endereço é obrigatório.');
            }
            if (data.congregationId !== undefined && !String(data.congregationId).trim()) {
                throw new Error('congregationId é obrigatório para o endereço.');
            }
        }
        if (data.visitStatus && !VALID_VISIT_STATUSES.includes(data.visitStatus as any)) {
            throw new Error(`visitStatus inválido: "${data.visitStatus}". Use: ${VALID_VISIT_STATUSES.join(', ')}`);
        }

        // Sanitização de URLs externas (defesa em profundidade)
        if (data.googleMapsLink) data.googleMapsLink = sanitizeUrl(data.googleMapsLink);
        if (data.wazeLink) data.wazeLink = sanitizeUrl(data.wazeLink);

        if (id) {
            // 1. Edição: busca o registro atual para detectar mudança em isActive
            const oldSnap = await getDoc(doc(db, TABLE, id));
            if (!oldSnap.exists()) {
                throw new Error('Endereço não encontrado');
            }
            const oldData = oldSnap.data();
            data = exclusiveMarks(data, oldData);
            // O contador do bairro inclui estudantes: a marcação também é feita por quem não pode
            // escrever no bairro, e assim nenhum caminho o desalinha
            const after = { ...oldData, ...data };
            const wasCounted = oldData.isActive !== false || oldData.isStudent === true;
            const isCounted = after.isActive !== false || after.isStudent === true;

            const batch = writeBatch(db);
            const addressRef = doc(db, TABLE, id);

            batch.update(addressRef, {
                ...data,
                updatedAt: serverTimestamp(),
            });

            // Se o status de atividade mudou, ajusta a contagem de endereços ativos no bairro
            const effectiveCityId = data.cityId || oldData.cityId;
            if (wasCounted !== isCounted && effectiveCityId) {
                const cityRef = doc(db, 'cities', effectiveCityId);
                batch.set(cityRef, {
                    stats: {
                        totalAddresses: increment(isCounted ? 1 : -1)
                    }
                }, { merge: true });
            }

            const changes: string[] = [];
            Object.keys(data).forEach(key => {
                if (key === 'updatedAt') return;
                let oldVal = oldData[key];
                let newVal = data[key];

                // Se for campo de data (inactivatedAt/createdAt), converte ambos para string formatada pt-BR
                if (key === 'inactivatedAt') {
                    const formatVal = (v: any) => {
                        if (v === null || v === undefined || v === '') return '';
                        if (v?.toDate && typeof v.toDate === 'function') {
                            return v.toDate().toLocaleString('pt-BR');
                        }
                        if (typeof v === 'string') {
                            const d = new Date(v);
                            return isNaN(d.getTime()) ? v : d.toLocaleString('pt-BR');
                        }
                        if (typeof v === 'number') {
                            return new Date(v).toLocaleString('pt-BR');
                        }
                        return '';
                    };
                    oldVal = formatVal(oldVal);
                    newVal = formatVal(newVal);
                }

                const strOld = oldVal === null || oldVal === undefined ? '' : String(oldVal);
                const strNew = newVal === null || newVal === undefined ? '' : String(newVal);

                if (strOld !== strNew) {
                    changes.push(`${key}: "${strOld || 'Vazio'}" -> "${strNew || 'Vazio'}"`);
                }
            });

            await batch.commit();
            await syncSnapshotMarks(id, data.congregationId || oldData.congregationId, data, oldData);

            // Propaga alterações públicas para snapshots de links compartilhados ativos
            try {
                const snapSyncPayload: Record<string, any> = {};
                const syncFields = ['street', 'lat', 'lng', 'googleMapsLink', 'wazeLink', 'gender', 'observations'] as const;
                syncFields.forEach((field) => {
                    if (data[field] !== undefined) {
                        snapSyncPayload[`data.${field}`] = data[field];
                    }
                });
                if (Object.keys(snapSyncPayload).length > 0) {
                    const snapDocs = await getDocs(
                        query(collection(db, 'shared_list_snapshots'), where('itemId', '==', id))
                    );
                    if (!snapDocs.empty) {
                        const snapBatch = writeBatch(db);
                        snapDocs.docs.forEach((s) => snapBatch.update(s.ref, snapSyncPayload));
                        await snapBatch.commit();
                    }
                }
            } catch (syncErr) {
                console.warn('[saveAddress] Falha ao sincronizar snapshot compartilhado:', syncErr);
            }

            const diffText = changes.length > 0 ? changes.join(' | ') : 'Nenhuma alteração de valor detectada';

            const formattedAddress = [data.street || oldData.street, data.number || oldData.number].filter(Boolean).join(', ');

            logActivity({
                level: 'SUCCESS',
                category: 'TERRITORY',
                action: 'ADDRESS_UPDATE',
                message: `ADDRESS_UPDATE: Endereço "${formattedAddress}" atualizado`,
                congregationId: data.congregationId || oldData.congregationId,
                details: `Alterações: [${diffText}] | CityID: ${effectiveCityId || ''}`
            });

            return { success: true, id };
        } else {
            // 2. Criação
            const batch = writeBatch(db);
            const newAddressRef = doc(collection(db, TABLE));

            data = exclusiveMarks(data, {});

            // Endereço novo é criado ativo por padrão; o de estudante já nasce desativado
            batch.set(newAddressRef, {
                ...data,
                isActive: data.isStudent !== true,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });

            // Incrementa stats.totalAddresses no bairro
            if (data.cityId) {
                const cityRef = doc(db, 'cities', data.cityId);
                batch.set(cityRef, {
                    stats: {
                        totalAddresses: increment(1)
                    }
                }, { merge: true });
            }

            await batch.commit();

            // Propaga alterações públicas para snapshots de links compartilhados ativos
            try {
                const snapSyncPayload: Record<string, any> = {};
                const syncFields = ['street', 'lat', 'lng', 'googleMapsLink', 'wazeLink', 'gender', 'observations', 'isActive'] as const;
                syncFields.forEach((field) => {
                    if (data[field] !== undefined) {
                        snapSyncPayload[`data.${field}`] = data[field];
                    }
                });
                if (Object.keys(snapSyncPayload).length > 0) {
                    const snapDocs = await getDocs(
                        query(collection(db, 'shared_list_snapshots'), where('itemId', '==', id))
                    );
                    if (!snapDocs.empty) {
                        const snapBatch = writeBatch(db);
                        snapDocs.docs.forEach((s) => snapBatch.update(s.ref, snapSyncPayload));
                        await snapBatch.commit();
                    }
                }
            } catch (syncErr) {
                console.warn('[saveAddress] Falha ao sincronizar snapshot compartilhado:', syncErr);
            }

            const formattedAddress = [data.street, data.number].filter(Boolean).join(', ');

            logActivity({
                level: 'SUCCESS',
                category: 'TERRITORY',
                action: 'ADDRESS_CREATE',
                message: `ADDRESS_CREATE: Adicionado novo endereço "${formattedAddress}"`,
                congregationId: data.congregationId,
                details: `CityID: ${data.cityId || ''} | Bairro: ${data.neighborhood || ''}`
            });

            return { success: true, id: newAddressRef.id };
        }
    } catch (error: any) {
        console.error('Error saving address:', error);
        return { success: false, error: error.message };
    }
}

/** Histórico de anotações do endereço (subcoleção: o Firestore não apaga junto com o pai) */
export async function deleteAddressHistory(id: string) {
    const history = await getDocs(collection(db, TABLE, id, 'history'));
    if (history.empty) return;
    const batch = writeBatch(db);
    history.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
}

/** As visitas ficam: quem foi registrada sem o endereço escrito o recebe antes de ele sair */
async function keepAddressOnVisits(id: string, address: { street?: string; number?: string; congregationId?: string }) {
    const addressText = formatAddressText(address);
    if (!addressText || !address.congregationId) return;
    const visits = await getDocs(query(
        collection(db, 'visits'),
        where('congregationId', '==', address.congregationId),
        where('addressId', '==', id)
    ));
    // Um por um, pelo limite de leituras das regras
    for (const visit of visits.docs) {
        if (!visit.data().addressText) await updateDoc(visit.ref, { addressText });
    }
}

export async function deleteAddress(id: string) {
    try {
        // 1. Busca prévia do endereço para obter cityId e status isActive
        const addrSnap = await getDoc(doc(db, TABLE, id));
        if (!addrSnap.exists()) {
            throw new Error('Endereço não encontrado');
        }
        const addrData = addrSnap.data();
        const cityId = addrData.cityId;
        const isCounted = addrData.isActive !== false || addrData.isStudent === true;

        await keepAddressOnVisits(id, addrData);
        await deleteAddressHistory(id);

        const batch = writeBatch(db);

        // Deleta o documento do endereço
        batch.delete(doc(db, TABLE, id));

        // Se o endereço entrava na conta, decrementa o stats.totalAddresses no bairro correspondente
        if (isCounted && cityId) {
            const cityRef = doc(db, 'cities', cityId);
            batch.set(cityRef, {
                stats: {
                    totalAddresses: increment(-1)
                }
            }, { merge: true });
        }

        await batch.commit();

        const formattedAddress = [addrData.street, addrData.number].filter(Boolean).join(', ');

        logActivity({
            level: 'WARN',
            category: 'TERRITORY',
            action: 'ADDRESS_DELETE',
            message: `ADDRESS_DELETE: Endereço "${formattedAddress}" excluído`,
            congregationId: addrData.congregationId,
            details: `ID: ${id} | CityID: ${cityId || ''}`
        });

        return { success: true };
    } catch (error: any) {
        console.error('Error deleting address:', error);
        return { success: false, error: error.message };
    }
}
