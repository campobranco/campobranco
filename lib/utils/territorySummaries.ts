import { collection, documentId, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { TerritorySummary } from '@/lib/utils/cardDisplay';

/**
 * Busca número e descrição dos territórios referenciados por uma coleção de shared_lists.
 */
export async function fetchTerritorySummaries(
    lists: Record<string, any>[]
): Promise<Map<string, TerritorySummary>> {
    const ids: string[] = Array.from(new Set<string>(
        lists.flatMap(l => Array.isArray(l.items) && l.items.length > 0 ? l.items : (l.territoryId ? [l.territoryId] : []))
    )).filter(Boolean);

    const territoriesMap = new Map<string, TerritorySummary>();
    // Limite de 30 valores por operador 'in' no Firestore
    for (let i = 0; i < ids.length; i += 30) {
        const chunk = ids.slice(i, i + 30);
        const snap = await getDocs(query(collection(db, 'territories'), where(documentId(), 'in', chunk)));
        snap.forEach(d => {
            const data = d.data() as any;
            territoriesMap.set(d.id, { id: d.id, name: data.name, description: data.description, notes: data.notes });
        });
    }
    return territoriesMap;
}
