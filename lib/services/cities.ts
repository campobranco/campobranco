// lib/services/cities.ts
// Serviço de cliente para gestão de cidades/bairros
// Substitui as APIs /api/cities/* para compatibilidade com plano Spark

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
    orderBy,
    serverTimestamp
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { logActivity } from '@/lib/services/audit_logs';

const TABLE = 'cities';

export async function getCities(congregationId: string) {
    try {
        const q = query(
            collection(db, TABLE),
            where('congregationId', '==', congregationId),
            orderBy('name')
        );
        const snapshot = await getDocs(q);
        return {
            success: true,
            cities: snapshot.docs.map(d => ({ id: d.id, ...d.data() }))
        };
    } catch (error: any) {
        console.error('Error fetching cities:', error);
        return { success: false, error: error.message };
    }
}

export async function createCity(data: {
    name: string;
    uf: string;
    congregationId: string;
    parentCity?: string | null;
    lat?: number | null;
    lng?: number | null;
}) {
    try {
        const docRef = await addDoc(collection(db, TABLE), {
            ...data,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        });

        logActivity({
            level: 'SUCCESS',
            category: 'TERRITORY',
            action: data.parentCity ? 'NEIGHBORHOOD_CREATE' : 'CITY_CREATE',
            message: `${data.parentCity ? 'NEIGHBORHOOD_CREATE' : 'CITY_CREATE'}: ${data.parentCity ? 'Bairro' : 'Cidade'} "${data.name}" cadastrado(a)`,
            congregationId: data.congregationId,
            details: `ID: ${docRef.id} | UF: ${data.uf}`
        });

        return { success: true, id: docRef.id };
    } catch (error: any) {
        console.error('Error creating city:', error);
        return { success: false, error: error.message };
    }
}

export async function updateCity(id: string, data: any) {
    try {
        const cityRef = doc(db, TABLE, id);
        const oldSnap = await getDoc(cityRef);
        const oldData = oldSnap.exists() ? oldSnap.data() : null;
        const cityName = data.name || oldData?.name || id;

        const changes: string[] = [];
        if (oldData) {
            Object.keys(data).forEach(key => {
                if (key === 'updatedAt') return;
                const oldVal = oldData[key];
                const newVal = data[key];
                if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
                    changes.push(`${key}: "${oldVal ?? ''}" -> "${newVal ?? ''}"`);
                }
            });
        }

        await updateDoc(cityRef, {
            ...data,
            updatedAt: serverTimestamp(),
        });

        const diffText = changes.length > 0 ? changes.join(' | ') : 'Nenhuma alteração de valor detectada';

        logActivity({
            level: 'INFO',
            category: 'TERRITORY',
            action: 'CITY_UPDATE',
            message: `CITY_UPDATE: Cidade/Bairro "${cityName}" atualizado(a)`,
            congregationId: data.congregationId || oldData?.congregationId,
            details: `Alterações: [${diffText}] | ID: ${id}`
        });

        return { success: true };
    } catch (error: any) {
        console.error('Error updating city:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Exclui uma cidade vazia: sem territórios, pontos de testemunho e pontos de referência.
 */
export async function deleteCity(id: string) {
    try {
        // 0. Busca prévia da cidade/bairro para pegar o nome
        const citySnap = await getDoc(doc(db, TABLE, id));
        const cityData = citySnap.exists() ? citySnap.data() : null;
        const cityName = cityData?.name || id;
        const isNeighborhood = !!cityData?.parentCity;

        // Só apaga vazia: território dentro bloqueia (e, com ele, endereços e visitas)
        const territoriesSnap = await getDocs(
            query(collection(db, 'territories'), where('cityId', '==', id))
        );
        if (!territoriesSnap.empty) {
            return {
                success: false,
                code: 'HAS_DEPENDENCIES',
                error: `Não é possível excluir: há ${territoriesSnap.size} território(s) em "${cityName}". Exclua os territórios primeiro.`
            };
        }

        // Pontos de testemunho e de referência também bloqueiam: nada sai junto em silêncio
        const attached = [
            { collectionName: 'witnessing_points', label: 'ponto(s) de testemunho' },
            { collectionName: 'reference_points', label: 'ponto(s) de referência' },
        ];
        for (const { collectionName, label } of attached) {
            const snap = await getDocs(query(collection(db, collectionName), where('cityId', '==', id)));
            if (snap.empty) continue;
            return {
                success: false,
                code: 'HAS_DEPENDENCIES',
                error: `Não é possível excluir: há ${snap.size} ${label} em "${cityName}". Exclua os pontos primeiro.`
            };
        }

        await deleteDoc(doc(db, TABLE, id));

        const correlationId = `cascade_del_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const actionName = isNeighborhood ? 'NEIGHBORHOOD_DELETE' : 'CITY_DELETE';
        const label = isNeighborhood ? 'Bairro' : 'Cidade';
        const verbGender = isNeighborhood ? 'excluído' : 'excluída';

        logActivity({
            level: 'WARN',
            category: 'TERRITORY',
            action: actionName,
            message: `${actionName}: ${label} "${cityName}" ${verbGender}`,
            congregationId: cityData?.congregationId,
            correlationId,
            details: `ID: ${id}`
        });

        return { success: true };
    } catch (error: any) {
        console.error('Error deleting city:', error);
        return { success: false, error: error.message };
    }
}
