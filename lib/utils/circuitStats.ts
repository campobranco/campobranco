import {
    collection, count, Firestore, getAggregateFromServer, getCountFromServer, getDocs, query, sum, where,
} from 'firebase/firestore';
import { totalResidentsFromAggregates } from './residents';
import { isWithin, lastWorkMs } from './coverage';

// Para o SC sem congregação as regras leem cada congregação do `in`, e uma consulta permite no
// máximo 10 leituras nas regras.
const CHUNK = 8;

export interface CircuitStats {
    congregations: { id: string; name: string; code?: string }[];
    cities: number;
    maps: number;
    addresses: number;
    residents: number;
    visits: number;
    coverage: number;
}

/** Números do circuito inteiro: a soma de todas as congregações com o carimbo dele. */
export async function fetchCircuitStats(
    db: Firestore,
    circuitCode: string,
    options: { includeResidents: boolean; serviceYear: { start: Date; end: Date } }
): Promise<CircuitStats> {
    const congsSnap = await getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', circuitCode)));
    const congregations = congsSnap.docs.map(d => {
        const data = d.data() as any;
        return { id: d.id, name: data.name || d.id, code: data.code };
    });

    const totals = { cities: 0, maps: 0, addresses: 0, residents: 0, visits: 0 };
    const territories = new Map<string, any>();
    const returnedMs = new Map<string, number>();

    for (let i = 0; i < congregations.length; i += CHUNK) {
        const ids = congregations.slice(i, i + CHUNK).map(c => c.id);
        const inChunk = where('congregationId', 'in', ids);
        const active = query(collection(db, 'addresses'), inChunk, where('isActive', '==', true));

        const [cities, territoriesSnap, addresses, visits, history, informed, couples] = await Promise.all([
            getCountFromServer(query(collection(db, 'cities'), inChunk)),
            getDocs(query(collection(db, 'territories'), inChunk)),
            getCountFromServer(active),
            getCountFromServer(query(collection(db, 'visits'), inChunk)),
            getDocs(query(collection(db, 'shared_lists'), inChunk, where('status', 'in', ['completed', 'archived']))),
            // Usa o índice (congregationId, isActive, residentsCount)
            options.includeResidents
                ? getAggregateFromServer(query(active, where('residentsCount', '>', 0)), { addresses: count(), residents: sum('residentsCount') })
                : null,
            // Só os casais são lidos: separar os sem número exigiria outro índice
            options.includeResidents
                ? getDocs(query(active, where('gender', 'in', ['CASAL', 'Casal', 'casal'])))
                : null,
        ]);

        totals.cities += cities.data().count;
        totals.maps += territoriesSnap.docs.length;
        totals.addresses += addresses.data().count;
        totals.visits += visits.data().count;
        if (informed && couples) {
            totals.residents += totalResidentsFromAggregates({
                addresses: addresses.data().count,
                informedAddresses: informed.data().addresses,
                informedSum: informed.data().residents || 0,
                couples: couples.docs.map(d => d.data()),
            });
        }

        territoriesSnap.docs.forEach(d => territories.set(d.id, d.data()));
        history.docs.forEach(d => {
            const data = d.data() as any;
            const ms = data.returnedAt?.toDate ? data.returnedAt.toDate().getTime() : (data.returnedAt ? new Date(data.returnedAt).getTime() : 0);
            // Só devolução dentro do período: uma posterior não apaga a cobertura
            if (!isWithin(ms, options.serviceYear.start, options.serviceYear.end)) return;
            [data.territoryId, ...(Array.isArray(data.items) ? data.items : [])]
                .forEach(id => id && returnedMs.set(id, ms));
        });
    }

    // Numerador e denominador saem da mesma lista: id que não é território não conta
    const { start, end } = options.serviceYear;
    const covered = Array.from(territories).filter(([id, t]) =>
        returnedMs.has(id) || isWithin(lastWorkMs(t), start, end)).length;

    return {
        congregations,
        ...totals,
        coverage: territories.size > 0 ? Math.floor((covered / territories.size) * 100) : 0,
    };
}
