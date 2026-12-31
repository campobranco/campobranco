import { collection, doc, Firestore, getDoc, getDocs, query, where } from 'firebase/firestore';

// Nas consultas `in` de `users` as regras leem cada congregação (isSameCircuit) além do próprio
// perfil, e uma consulta permite no máximo 10 leituras: não cabem 30 ids por lote.
export const CIRCUIT_QUERY_CHUNK = 8;

export interface CircuitMember {
    id: string;
    congregationId?: string | null;
    circuitCode?: string | null;
    [field: string]: any;
}

/**
 * Membros do circuito do SC: pelas congregações do circuito, mais os sem congregação carimbados
 * com o circuito, mais o próprio SC (o circuito dele fica em `circuitId`). `users.circuitCode`
 * sozinho não serve: é uma cópia que falta ou diverge em cadastro antigo.
 */
export async function fetchCircuitMembers(db: Firestore, circuitCode: string, selfId: string): Promise<CircuitMember[]> {
    const users = collection(db, 'users');
    const congsSnap = await getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', circuitCode)));
    const congIds = congsSnap.docs.map(d => d.id);

    const batches: string[][] = [];
    for (let i = 0; i < congIds.length; i += CIRCUIT_QUERY_CHUNK) {
        batches.push(congIds.slice(i, i + CIRCUIT_QUERY_CHUNK));
    }

    const [selfSnap, stampedSnap, ...batchSnaps] = await Promise.all([
        getDoc(doc(users, selfId)),
        getDocs(query(users, where('circuitCode', '==', circuitCode))),
        ...batches.map(ids => getDocs(query(users, where('congregationId', 'in', ids)))),
    ]);

    const members = new Map<string, CircuitMember>();
    const add = (id: string, data: any) => members.set(id, { ...data, id });

    batchSnaps.forEach(snap => snap.docs.forEach(d => add(d.id, d.data())));
    // Carimbo antigo não traz de volta quem hoje é de congregação de outro circuito
    stampedSnap.docs.forEach(d => {
        const data = d.data();
        if (!data.congregationId || congIds.includes(data.congregationId)) add(d.id, data);
    });
    if (selfSnap.exists()) add(selfSnap.id, selfSnap.data());

    return Array.from(members.values());
}
