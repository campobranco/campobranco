import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export interface CachedUserSummary {
    name?: string;
    photoURL?: string;
}

const USER_CACHE_TTL_MS = 5 * 60 * 1000;
const userCache = new Map<string, { expiresAt: number; data: CachedUserSummary | null }>();
const inFlightRequests = new Map<string, Promise<CachedUserSummary | null>>();

/**
 * Busca dados básicos de um usuário com cache em memória e deduplicação inFlight.
 */
export async function getCachedUserSummary(userId: string): Promise<CachedUserSummary | null> {
    if (!userId) return null;

    const cached = userCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
    }

    const inFlight = inFlightRequests.get(userId);
    if (inFlight) {
        return inFlight;
    }

    const promise = (async () => {
        try {
            const snap = await getDoc(doc(db, 'users', userId));
            const data: CachedUserSummary | null = snap.exists()
                ? {
                    name: snap.data().name,
                    photoURL: snap.data().photoURL,
                }
                : null;
            userCache.set(userId, { expiresAt: Date.now() + USER_CACHE_TTL_MS, data });
            return data;
        } catch {
            return null;
        } finally {
            inFlightRequests.delete(userId);
        }
    })();

    inFlightRequests.set(userId, promise);
    return promise;
}
