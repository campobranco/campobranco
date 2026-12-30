/**
 * Matriz de permissões, lote 3: ciclo de visitas em território alheio (função real do app
 * sob as regras) e escopo de circuito do SC.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/territory-cycle-lote3"
 */
import { readFileSync } from 'fs';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { getLatestTerritoryCycleVisits } from '@/lib/services/shared_lists';

let mockDb: any;
jest.mock('@/lib/firebase', () => ({
    get db() { return mockDb; },
    auth: {},
}));

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-cycle-lote3',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

// Oito congregações no circuito C1: o tamanho do lote que o painel do SC consulta com `in`
const CIRCUIT_CONGS = ['congA', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
const day = (d: number) => Timestamp.fromDate(new Date(Date.UTC(2026, 9, d)));

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/sc': { role: 'SC', congregationId: null, circuitId: 'C1' },
            'users/scInA': { role: 'SC', congregationId: 'congA', circuitId: 'C1' },
            'users/scSemCircuito': { role: 'SC', congregationId: null },
            'users/servantA': { role: 'SERVO', congregationId: 'congA' },
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/servantB': { role: 'SERVO', congregationId: 'congB' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'territories/tB': { congregationId: 'congB', activeLinkIds: [] },
            // Ciclo anterior e ciclo mais recente, ambos já devolvidos
            'shared_lists/old': { congregationId: 'congB', items: ['tB'], status: 'completed', assignedAt: day(1) },
            'shared_lists/last': { congregationId: 'congB', items: ['tB'], status: 'completed', assignedAt: day(10) },
            'visits/vOld': { congregationId: 'congB', territoryId: 'tB', sharedListId: 'old', addressId: 'a1', status: 'absent', createdAt: day(2) },
            'visits/vLast': { congregationId: 'congB', territoryId: 'tB', sharedListId: 'last', addressId: 'a1', status: 'contacted', createdAt: day(11) },
            'reports/rB': { congregationId: 'congB' },
            'closed_service_years/congB_2026': { congregationId: 'congB' },
        };
        for (const id of CIRCUIT_CONGS) {
            docs[`congregations/${id}`] = { name: id, circuitCode: 'C1' };
            docs[`shared_lists/card_${id}`] = { congregationId: id, items: [], status: 'completed' };
            docs[`reports/r_${id}`] = { congregationId: id };
            docs[`closed_service_years/${id}_2026`] = { congregationId: id };
        }
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@teste.com` }).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const byCong = (uid: string, name: string, congregationId: string) =>
    getDocs(query(collection(as(uid), name), where('congregationId', '==', congregationId)));

describe('último ciclo de um território', () => {
    const cycleAs = (uid: string) => {
        mockDb = as(uid);
        return getLatestTerritoryCycleVisits('tB');
    };

    it.each(['servantA', 'elderA', 'pubA', 'scInA', 'servantB'])('%s lê o ciclo mais recente', async (uid) => {
        const result = await cycleAs(uid);
        expect(result.latestShareId).toBe('last');
        expect(result.latestVisitsByAddress.get('a1')?.status).toBe('contacted');
    });

    it.each(['loose', 'sc'])('%s (sem vínculo, fora do circuito) não lê', async (uid) => {
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        const result = await cycleAs(uid);
        log.mockRestore();
        expect(result.latestShareId).toBeNull();
        expect(result.latestVisitsByAddress.size).toBe(0);
        await assertFails(getDocs(query(collection(as(uid), 'visits'),
            where('congregationId', '==', 'congB'), where('territoryId', '==', 'tB'))));
    });

    it('não reabre listagem de gestão nem escrita alheia', async () => {
        await assertFails(byCong('servantA', 'shared_lists', 'congB'));
        await assertFails(getDocs(query(collection(as('servantA'), 'shared_lists'), where('items', 'array-contains', 'tB'))));
        await assertFails(updateDoc(at('servantA', 'shared_lists/last'), { status: 'active' }));
        await assertFails(updateDoc(at('servantA', 'visits/vLast'), { status: 'absent' }));
        await assertFails(updateDoc(at('servantA', 'territories/tB'), { notes: 'x' }));
    });
});

describe('SC só no próprio circuito', () => {
    const COLLECTIONS = ['shared_lists', 'closed_service_years', 'reports'];

    it.each(['sc', 'scInA'])('%s lista e abre os do circuito', async (uid) => {
        for (const name of COLLECTIONS) await assertSucceeds(byCong(uid, name, 'c2'));
        await assertSucceeds(getDoc(at(uid, 'closed_service_years/c2_2026')));
        await assertSucceeds(getDoc(at(uid, 'reports/r_c2')));
    });

    it('o painel consulta o circuito em lotes de 8', async () => {
        await assertSucceeds(getDocs(query(collection(as('sc'), 'shared_lists'),
            where('congregationId', 'in', CIRCUIT_CONGS), where('status', 'in', ['completed', 'archived']))));
    });

    it.each(['sc', 'scInA', 'scSemCircuito'])('%s não lista os de outro circuito', async (uid) => {
        for (const name of COLLECTIONS) {
            await assertFails(byCong(uid, name, 'congB'));
            await assertFails(getDocs(collection(as(uid), name)));
        }
        await assertFails(getDoc(at(uid, 'closed_service_years/congB_2026')));
        await assertFails(getDoc(at(uid, 'reports/rB')));
        await assertFails(getDocs(query(collection(as(uid), 'shared_lists'),
            where('congregationId', 'in', ['c2', 'congB']))));
    });

    it('SC sem circuito não lista nada', async () => {
        for (const name of COLLECTIONS) await assertFails(byCong('scSemCircuito', name, 'c2'));
    });

    it('grava e exclui reports só no circuito', async () => {
        await assertSucceeds(setDoc(at('sc', 'reports/novo'), { congregationId: 'c2' }));
        await assertSucceeds(updateDoc(at('sc', 'reports/novo'), { total: 1 }));
        await assertSucceeds(deleteDoc(at('sc', 'reports/novo')));
        await assertFails(setDoc(at('sc', 'reports/fora'), { congregationId: 'congB' }));
        await assertFails(updateDoc(at('sc', 'reports/rB'), { total: 1 }));
        await assertFails(updateDoc(at('sc', 'reports/rB'), { congregationId: 'c2' }));
        await assertFails(updateDoc(at('sc', 'reports/r_c2'), { congregationId: 'congB' }));
        await assertFails(deleteDoc(at('sc', 'reports/rB')));
    });

    it('ADMIN continua global', async () => {
        for (const name of COLLECTIONS) {
            await assertSucceeds(byCong('admin', name, 'congB'));
            await assertSucceeds(getDocs(collection(as('admin'), name)));
        }
        await assertSucceeds(updateDoc(at('admin', 'reports/rB'), { total: 1 }));
    });
});
