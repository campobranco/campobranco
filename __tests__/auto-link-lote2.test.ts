/**
 * Lote 2 da matriz: vínculo automático pelo link, autor da visita e histórico próprio.
 * Firestore em memória: exercita o código do cliente. A fronteira das regras está em
 * __tests__/integration/firestore-rules-lote2.test.ts.
 */
import { reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked } from '../lib/services/visits';
import { getSharedListWithData, processSharedListAction } from '../lib/services/shared_lists';
import { ensureUserProfileMutation } from '../lib/contracts/mutations/authMutations';
import { visitHistoryFilters } from '../lib/utils/visitHistory';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();
let mockNextId = 0;

jest.mock('firebase/firestore', () => {
    const apply = (path: string, data: any, base: any) => {
        const next = { ...base };
        for (const [key, value] of Object.entries(data)) {
            if (value === 'DELETE') delete next[key];
            else next[key] = value;
        }
        mockDocs.set(path, next);
    };
    const snap = (path: string) => ({
        id: path.split('/').pop(),
        ref: { path, id: path.split('/').pop() },
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    const getDoc = async (ref: any) => snap(ref.path);
    const getDocs = async (q: any) => {
        const docs = Array.from(mockDocs.keys())
            .filter(path => path.split('/').length === 2 && path.startsWith(`${q.path}/`))
            .filter(path => (q.filters || []).every(([field, op, value]: any) =>
                op === '==' ? mockDocs.get(path)[field] === value : true))
            .map(snap);
        return { docs, empty: docs.length === 0 };
    };
    const set = async (ref: any, data: any) => apply(ref.path, data, {});
    const update = async (ref: any, data: any) => apply(ref.path, data, mockDocs.get(ref.path));
    const remove = async (ref: any) => { mockDocs.delete(ref.path); };
    const writer = { set, update, delete: remove };
    return {
        doc: (parent: any, ...parts: string[]) => {
            const path = parts.length ? parts.join('/') : `${parent.path}/auto${++mockNextId}`;
            return { path, id: path.split('/').pop() };
        },
        collection: (_db: any, path: string) => ({ path }),
        query: (coll: any, ...filters: any[]) => ({ path: coll.path, filters: filters.filter(Array.isArray) }),
        where: (...args: any[]) => args,
        orderBy: () => null,
        limit: () => null,
        getDoc,
        getDocs,
        setDoc: set,
        updateDoc: update,
        deleteDoc: remove,
        addDoc: async (coll: any, data: any) => {
            const id = `auto${++mockNextId}`;
            apply(`${coll.path}/${id}`, data, {});
            return { id };
        },
        writeBatch: () => ({ ...writer, commit: async () => {} }),
        runTransaction: async (_db: any, fn: any) => fn({ ...writer, get: getDoc }),
        serverTimestamp: () => new Date(),
        deleteField: () => 'DELETE',
        Timestamp: { fromDate: (date: Date) => date },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));

jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const login = (uid: string) => { (auth as any).currentUser = { uid }; };
const user = (uid: string) => mockDocs.get(`users/${uid}`);
const visits = () => Array.from(mockDocs).filter(([path]) => path.startsWith('visits/')).map(([, data]) => data);
const visit = { addressId: 'addr1', territoryId: 'terrA', status: 'contacted', userName: 'Ana', visitDate: new Date().toISOString() };

beforeEach(() => {
    mockDocs.clear();
    login('loose');
    mockDocs.set('congregations/congA', { name: 'A', circuitCode: 'C1' });
    mockDocs.set('users/loose', { role: 'PUBLICADOR', congregationId: null });
    mockDocs.set('users/pubB', { role: 'PUBLICADOR', congregationId: 'congB' });
    mockDocs.set('territories/terrA', { congregationId: 'congA', assignedToUsers: ['outro'] });
    mockDocs.set('shared_lists/card', {
        congregationId: 'congA', status: 'active', items: ['terrA'], assignedTo: 'outro', assignedAt: ago(2),
    });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('1. registrar visita pelo link vincula', () => {
    it('vincula quem está sem congregação, mesmo com o cartão de outro responsável', async () => {
        expect((await reportVisit('card', visit)).success).toBe(true);
        expect(user('loose')).toMatchObject({
            congregationId: 'congA', circuitCode: 'C1', role: 'PUBLICADOR', joinProof: { sharedListId: 'card' },
        });
    });

    it('vincula também ao mudar o resultado de uma visita do link', async () => {
        mockDocs.set('visits/v1', { sharedListId: 'card', addressId: 'addr1', userId: 'outro', createdAt: ago(1) });
        await reportVisit('card', visit);
        expect(user('loose').congregationId).toBe('congA');
    });

    it('vincula pela marcação em lote na devolução', async () => {
        mockDocs.set('shared_list_snapshots/s1', { sharedListId: 'card', itemId: 'addr1', type: 'address', data: {} });
        expect((await markAllAddressesAsWorked({ shareId: 'card', userId: 'loose', userName: 'Ana' })).count).toBe(1);
        expect(user('loose').congregationId).toBe('congA');
    });

    it('link vencido não registra nem vincula', async () => {
        mockDocs.get('shared_lists/card').expiresAt = { toDate: () => ago(1) };
        expect((await reportVisit('card', visit)).success).toBe(false);
        expect(user('loose').congregationId).toBeNull();
    });
});

describe('2. aceitar a responsabilidade', () => {
    const accept = () => processSharedListAction('card', 'acceptResponsibility', {
        userId: 'loose', userName: 'Ana', userCongregationId: 'congA',
    });

    it('vincula quem está sem congregação', async () => {
        mockDocs.get('shared_lists/card').assignedTo = '';
        await expect(accept()).resolves.toEqual({ success: true, reloadRequired: true });
        expect(user('loose').congregationId).toBe('congA');
    });

    it('aceite recusado (cartão de outro responsável) não vincula', async () => {
        expect((await accept()).success).toBe(false);
        expect(user('loose').congregationId).toBeNull();
    });
});

describe('3. vínculo existente não é sobrescrito', () => {
    it('quem é de outra congregação ajuda: visita na dona do cartão, com o nome e sem marcação', async () => {
        login('pubB');
        await reportVisit('card', visit);
        expect(user('pubB')).toEqual({ role: 'PUBLICADOR', congregationId: 'congB' });
        expect(visits()).toEqual([expect.objectContaining({ congregationId: 'congA', publisherName: 'Ana', userId: 'pubB' })]);
    });
});

describe('4. conta sem visita não vincula', () => {
    it('abrir o link não vincula', async () => {
        await getSharedListWithData('card');
        expect(user('loose').congregationId).toBeNull();
    });

    it('perfil novo nasce publicador sem congregação', async () => {
        await ensureUserProfileMutation({ uid: 'novo', email: 'novo@teste.com', displayName: 'Novo' });
        expect(user('novo')).toMatchObject({ role: 'PUBLICADOR', congregationId: null });
    });
});

describe('5. privilégio antigo não volta', () => {
    it('entra como publicador comum, sem as permissões que sobraram', async () => {
        user('loose').permissions = { maps: { edit: true }, links: { create: true } };
        await reportVisit('card', visit);
        expect(user('loose')).toMatchObject({ role: 'PUBLICADOR', congregationId: 'congA' });
        expect(user('loose')).not.toHaveProperty('permissions');
    });

    it('quem ainda tem privilégio gravado não é vinculado sozinho', async () => {
        user('loose').role = 'SERVO';
        expect((await reportVisit('card', visit)).success).toBe(true);
        expect(user('loose').congregationId).toBeNull();
    });
});

describe('6. autor da visita', () => {
    it.each([[undefined], [null], ['anonymous'], ['outro']])('grava o usuário autenticado (tela mandando %s)', async (userId) => {
        await reportVisit('card', { ...visit, userId });
        expect(visits()[0].userId).toBe('loose');
    });

    it('mudar o resultado no mesmo ciclo mantém o autor', async () => {
        mockDocs.set('visits/v1', { sharedListId: 'card', addressId: 'addr1', userId: 'outro', createdAt: ago(1) });
        await reportVisit('card', visit);
        expect(visits()).toEqual([expect.objectContaining({ userId: 'outro', status: 'contacted' })]);
    });

    describe('cartão reaproveitado: visita do ciclo anterior', () => {
        const old = { sharedListId: 'card', addressId: 'addr1', userId: 'outro', status: 'moved', createdAt: ago(48) };
        beforeEach(() => mockDocs.set('visits/old', { ...old }));

        it('não é sobrescrita; a nova fica com quem registrou', async () => {
            await reportVisit('card', visit);
            expect(mockDocs.get('visits/old')).toEqual(old);
            expect(visits().map(v => v.userId).sort()).toEqual(['loose', 'outro']);
        });

        it('não é apagada ao remover a resposta do ciclo atual', async () => {
            await reportVisit('card', visit);
            await deleteVisitByAddressAndShare('addr1', 'card');
            expect(visits()).toEqual([old]);
        });

        it('não é reescrita pela marcação em lote', async () => {
            mockDocs.set('shared_list_snapshots/s1', { sharedListId: 'card', itemId: 'addr1', type: 'address', data: {} });
            await markAllAddressesAsWorked({ shareId: 'card', userId: 'loose', userName: 'Ana' });
            expect(mockDocs.get('visits/old')).toEqual(old);
            expect(visits()).toHaveLength(2);
        });
    });
});

describe('6 e 7. histórico do painel', () => {
    const viewer = { uid: 'u1', role: 'PUBLICADOR', congregationId: 'congB', isElder: false, isServant: false };

    it('o próprio vale pelo autor, em qualquer congregação e sem vínculo', () => {
        expect(visitHistoryFilters('mine', viewer)).toEqual([['userId', 'u1']]);
        expect(visitHistoryFilters('mine', { ...viewer, congregationId: null })).toEqual([['userId', 'u1']]);
        expect(visitHistoryFilters('mine', { ...viewer, role: 'SERVO', isServant: true })).toEqual([['userId', 'u1']]);
    });

    it('publicador só vê as próprias, mesmo na página "todas"', () => {
        expect(visitHistoryFilters('all', viewer)).toEqual([['userId', 'u1']]);
    });

    it('a visão da congregação continua para quem cuida', () => {
        expect(visitHistoryFilters('all', { ...viewer, role: 'SERVO', isServant: true })).toEqual([['congregationId', 'congB']]);
        expect(visitHistoryFilters('all', { ...viewer, role: 'ADMIN', congregationId: null })).toEqual([]);
        expect(visitHistoryFilters('all', { ...viewer, role: 'SERVO', isServant: true, congregationId: null })).toBeNull();
    });
});
