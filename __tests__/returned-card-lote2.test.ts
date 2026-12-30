/**
 * Lote 2 (cartão devolvido nas 24h): devolvido é trabalho acabado. Quem não cuida dos
 * territórios não registra, edita nem exclui visita sem pegar o território de volta.
 * Firestore em memória: exercita o código do cliente.
 */
import { reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked } from '../lib/services/visits';
import { createSharedList, processSharedListAction } from '../lib/services/shared_lists';
import { updateVisitHistoryMutation, deleteVisitHistoryMutation } from '../lib/contracts/mutations/visitMutations';
import { caresForCongregation, RETURNED_CARD_MESSAGE } from '../lib/utils/returnedCard';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();
let mockNextId = 0;

jest.mock('firebase/firestore', () => {
    const stamp = (date: Date) => ({ toDate: () => date });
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
        serverTimestamp: () => stamp(new Date()),
        deleteField: () => 'DELETE',
        Timestamp: { fromDate: (date: Date) => stamp(date) },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));

jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

const HOUR = 3_600_000;
const login = (uid: string) => { (auth as any).currentUser = { uid }; };
const list = () => mockDocs.get('shared_lists/terrA');
const visits = () => Array.from(mockDocs).filter(([path]) => path.startsWith('visits/'));
const hoursLeft = () => (list().expiresAt.toDate().getTime() - Date.now()) / HOUR;
const visit = { addressId: 'addrA', territoryId: 'terrA', status: 'contacted', userName: 'Ana' };
const register = (extra: object = {}) => reportVisit('terrA', { ...visit, visitDate: new Date().toISOString(), ...extra });

const actor = { userId: 'pubA', userName: 'Ana', currentUserRole: 'PUBLICADOR' };
const returnMap = () => processSharedListAction('terrA', 'returnMap', actor);
const takeBack = () => processSharedListAction('terrA', 'returnTerritory', { ...actor, territoryId: 'terrA', undo: true });
const refused = { success: false, error: RETURNED_CARD_MESSAGE };

let visitId: string;

beforeEach(async () => {
    jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
    mockDocs.clear();
    mockDocs.set('congregations/congA', { circuitCode: 'C1' });
    mockDocs.set('territories/terrA', { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] });
    mockDocs.set('addresses/addrA', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1', number: '10' });
    mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
    await createSharedList({
        title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
        assignedTo: 'pubA', assignedName: 'Ana', expiresInHours: 7 * 24, territories: [{ id: 'terrA', name: 'A' }],
    });
    login('pubA');
    visitId = (await register()).id as string;
});

afterEach(() => jest.useRealTimers());

describe('devolvido: publicador precisa pegar o território de volta', () => {
    beforeEach(async () => { expect((await returnMap()).success).toBe(true); });

    it('não cria visita nova', async () => {
        mockDocs.delete(`visits/${visitId}`);
        expect(await register()).toEqual(refused);
        expect(visits()).toHaveLength(0);
    });

    it('não edita nem exclui pelo link', async () => {
        expect(await register({ status: 'moved' })).toEqual(refused);
        expect(await deleteVisitByAddressAndShare('addrA', 'terrA')).toEqual(refused);
        expect(mockDocs.get(`visits/${visitId}`).status).toBe('contacted');
    });

    it('não marca todos como trabalhados', async () => {
        mockDocs.delete(`visits/${visitId}`);
        const result = await markAllAddressesAsWorked({ shareId: 'terrA', userId: 'pubA', userName: 'Ana' });
        expect(result).toMatchObject(refused);
        expect(visits()).toHaveLength(0);
    });

    it('não edita nem exclui a própria visita pelo histórico', async () => {
        expect(await updateVisitHistoryMutation({ visitId, notes: 'x', status: 'moved' }))
            .toEqual({ success: false, message: RETURNED_CARD_MESSAGE });
        expect(await deleteVisitHistoryMutation({ visitId }))
            .toEqual({ success: false, message: RETURNED_CARD_MESSAGE });
        expect(mockDocs.get(`visits/${visitId}`).status).toBe('contacted');
    });

    it('quem está sem congregação não registra nem é vinculado', async () => {
        mockDocs.set('users/novo', { role: 'PUBLICADOR' });
        login('novo');
        expect(await register()).toEqual(refused);
        expect(mockDocs.get('users/novo').congregationId).toBeUndefined();
    });

    it('pegando de volta, registra, edita e exclui de novo', async () => {
        expect((await takeBack()).success).toBe(true);
        expect((await register({ status: 'moved' })).success).toBe(true);
        expect((await updateVisitHistoryMutation({ visitId, notes: 'x', status: 'contacted' })).success).toBe(true);
        expect((await deleteVisitByAddressAndShare('addrA', 'terrA')).success).toBe(true);
        expect(visits()).toHaveLength(0);
    });

    it('passadas as 24h, o histórico próprio volta ao que era', async () => {
        jest.advanceTimersByTime(25 * HOUR);
        expect((await updateVisitHistoryMutation({ visitId, notes: 'x', status: 'moved' })).success).toBe(true);
    });

    it('visita de ciclo anterior do cartão não é barrada', async () => {
        mockDocs.set('visits/antiga', {
            sharedListId: 'terrA', userId: 'pubA', createdAt: { toDate: () => new Date('2026-11-01T12:00:00Z') },
        });
        expect((await deleteVisitHistoryMutation({ visitId: 'antiga' })).success).toBe(true);
    });
});

describe('quem cuida dos territórios não é travado', () => {
    beforeEach(async () => { await returnMap(); });

    it.each([
        ['SERVO', {}], ['ANCIAO', {}], ['SC', { circuitId: 'C1' }], ['PUBLICADOR', { permissions: { maps: { edit: true } } }],
    ])('%s %j da congregação', async (role, extra) => {
        mockDocs.set('users/cuida', { role, congregationId: 'congA', ...extra });
        login('cuida');
        expect((await register({ status: 'moved' })).success).toBe(true);
        expect((await updateVisitHistoryMutation({ visitId, notes: 'x', status: 'contacted' })).success).toBe(true);
        expect((await deleteVisitByAddressAndShare('addrA', 'terrA')).success).toBe(true);
    });

    it('servo de outra congregação tem acesso de publicador', async () => {
        mockDocs.set('users/fora', { role: 'SERVO', congregationId: 'congB' });
        login('fora');
        expect(await register()).toEqual(refused);
    });

    it.each([
        ['sem ter entrado em congregação', {}],
        ['vinculado a outra congregação', { congregationId: 'congB' }],
    ])('SC do circuito %s cuida do cartão', async (_caso, extra) => {
        mockDocs.set('users/sc', { role: 'SC', circuitId: 'C1', ...extra });
        login('sc');
        expect((await register({ status: 'moved' })).success).toBe(true);
        expect((await updateVisitHistoryMutation({ visitId, notes: 'x', status: 'contacted' })).success).toBe(true);
        expect((await deleteVisitByAddressAndShare('addrA', 'terrA')).success).toBe(true);
        expect((await markAllAddressesAsWorked({ shareId: 'terrA', userId: 'sc', userName: 'SC' })).success).toBe(true);
    });

    it.each([
        ['de outro circuito', { circuitId: 'C2' }],
        ['de outro circuito, mesmo na congregação do cartão', { circuitId: 'C2', congregationId: 'congA' }],
        ['sem circuito', { congregationId: 'congA' }],
    ])('SC %s é publicador', async (_caso, extra) => {
        mockDocs.set('users/sc', { role: 'SC', ...extra });
        login('sc');
        expect(await register()).toEqual(refused);
        expect(await deleteVisitByAddressAndShare('addrA', 'terrA')).toEqual(refused);
        expect(await deleteVisitHistoryMutation({ visitId })).toEqual({ success: false, message: RETURNED_CARD_MESSAGE });
    });

    it.each(['SERVO', 'ANCIAO'])('%s não ganha o circuito, só a própria congregação', (role) => {
        expect(caresForCongregation({ role, congregationId: 'congB', circuitId: 'C1' }, 'congA', 'C1')).toBe(false);
    });

    it('ADMIN cuida de qualquer congregação', () => {
        expect(caresForCongregation({ role: 'ADMIN' }, 'congA')).toBe(true);
    });
});

it('pegar de volta e devolver de novo reinicia as 24h', async () => {
    await returnMap();
    expect(hoursLeft()).toBeCloseTo(24, 5);
    jest.advanceTimersByTime(20 * HOUR);
    expect(hoursLeft()).toBeCloseTo(4, 5);
    expect((await takeBack()).success).toBe(true);
    jest.advanceTimersByTime(10 * HOUR);
    expect((await returnMap()).success).toBe(true);
    expect(hoursLeft()).toBeCloseTo(24, 5);
    // 30h depois da primeira devolução ainda dá para pegar de volta, com a validade escolhida
    expect((await takeBack()).success).toBe(true);
    expect(hoursLeft()).toBeCloseTo(7 * 24 - 30, 5);
});
