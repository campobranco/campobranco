import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase';

const REGISTRY_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutos
const registryCache = new Map<string, { expiresAt: number; data: any }>();
const registryInFlight = new Map<string, Promise<any>>();

export function invalidateRegistryCache(congregationId?: string) {
    if (!congregationId) {
        registryCache.clear();
        return;
    }
    for (const key of Array.from(registryCache.keys())) {
        if (key.startsWith(`${congregationId}:`)) {
            registryCache.delete(key);
        }
    }
}

export async function getRegistryData(congregationId: string, includeSharedLists: boolean = false) {
    if (!congregationId) {
        return { success: false, error: "ID da congregação é obrigatório." };
    }

    const cacheKey = `${congregationId}:${includeSharedLists ? '1' : '0'}`;
    const cached = registryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
    }

    const inFlight = registryInFlight.get(cacheKey);
    if (inFlight) {
        return inFlight;
    }

    const request = (async () => {
        try {
            const terrQuery = query(collection(db, 'territories'), where('congregationId', '==', congregationId));
            const cityQuery = query(collection(db, 'cities'), where('congregationId', '==', congregationId));

            const promises: Promise<any>[] = [
                getDocs(terrQuery),
                getDocs(cityQuery)
            ];

            if (includeSharedLists) {
                const listsQuery = query(collection(db, 'shared_lists'), where('congregationId', '==', congregationId));
                promises.push(getDocs(listsQuery));
            }

            const results = await Promise.all(promises);
            const terrSnap = results[0];
            const citySnap = results[1];
            const listsSnap = includeSharedLists ? results[2] : null;

            const territories = terrSnap.docs.map((doc: any) => {
                const data = doc.data();
                return {
                    id: doc.id,
                    ...data,
                    description: data.description ?? data.notes ?? '',
                };
            });

            const cities = citySnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));
            const shared_lists = listsSnap ? listsSnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() })) : [];

            const result = { success: true, territories, cities, shared_lists };
            registryCache.set(cacheKey, {
                expiresAt: Date.now() + REGISTRY_CACHE_TTL_MS,
                data: result
            });
            return result;
        } catch (error: any) {
            console.error('Error in getRegistryData:', error);
            return { success: false, error: error.message };
        } finally {
            registryInFlight.delete(cacheKey);
        }
    })();

    registryInFlight.set(cacheKey, request);
    return request;
}
