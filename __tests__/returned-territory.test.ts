/**
 * Território devolvido sozinho (botão ✓ do cartão): o cartão segue ativo, mas o território
 * devolvido não recebe visita nem edição enquanto não for retomado.
 */
import { readFileSync } from 'fs';
import { reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked } from '../lib/services/visits';
import { createSharedList, processSharedListAction } from '../lib/services/shared_lists';
import { updateVisitHistoryMutation, deleteVisitHistoryMutation } from '../lib/contracts/mutations/visitMutations';
import { RETURNED_CARD_MESSAGE } from '../lib/utils/returnedCard';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();
let mockNextId = 0;

jest.mock('firebase/firestore', () => {
    const stamp = (date: Date) => ({ toDate: () => date });
    const apply = (path: string, data: any, base: any) => {
        const next = { ...base };
        for (const [key, value] of Object.entries(data)) {
            const [field, sub] = key.split('.');
            if (sub) next[field] = { ...next[field], [sub]: value };
            else if (value === 'DELETE') delete next[key];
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
const visits = () => Array.from(mockDocs).filter(([path]) => path.startsWith('visits/'));
const actor = { userId: 'pubA', userName: 'Ana', currentUserRole: 'PUBLICADOR' };
const refused = { success: false, error: RETURNED_CARD_MESSAGE };

const ids = ['terrA', 'terrB'];
let shareId: string;
const reg = (t: 'A' | 'B', extra: object = {}) => reportVisit(shareId, {
    addressId: `addr${t}`, territoryId: `terr${t}`, status: 'contacted', userName: 'Ana',
    visitDate: new Date().toISOString(), ...extra,
});
const give = (territoryId: string, undo = false) =>
    processSharedListAction(shareId, 'returnTerritory', { ...actor, territoryId, undo });
const newCard = async (expiresInHours?: number) => {
    const created = await createSharedList({
        title: 'Cartão', type: 'territory', items: ids, congregationId: 'congA', expiresInHours,
        assignedTo: 'pubA', assignedName: 'Ana', territories: ids.map(id => ({ id, name: id })),
    }) as any;
    shareId = created.id || created.data?.id;
    expect(shareId).toBeTruthy();
};

beforeEach(async () => {
    jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
    mockDocs.clear();
    mockDocs.set('congregations/congA', { circuitCode: 'C1' });
    for (const t of ['A', 'B']) {
        mockDocs.set(`territories/terr${t}`, { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] });
        mockDocs.set(`addresses/addr${t}`, { congregationId: 'congA', territoryId: `terr${t}`, street: `Rua ${t}`, number: '1' });
    }
    mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
    login('pubA');
});

afterEach(() => jest.useRealTimers());

describe.each([['com validade', 7 * 24], ['sem validade', undefined]])('território devolvido sozinho, link %s', (_nome, hours) => {
    let visitId: string;
    beforeEach(async () => {
        await newCard(hours);
        visitId = (await reg('A')).id as string;
        expect((await give('terrA')).success).toBe(true);
        expect(mockDocs.get(`shared_lists/${shareId}`).status).toBe('active');
    });

    it('não cria visita nova', async () => {
        mockDocs.delete(`visits/${visitId}`);
        expect(await reg('A')).toEqual(refused);
        expect(visits()).toHaveLength(0);
    });

    it('não edita nem exclui, pelo link ou pelo histórico', async () => {
        expect(await reg('A', { status: 'moved' })).toEqual(refused);
        expect(await deleteVisitByAddressAndShare('addrA', shareId)).toEqual(refused);
        const msg = { success: false, message: RETURNED_CARD_MESSAGE };
        expect(await updateVisitHistoryMutation({ visitId, notes: '', status: 'moved' })).toEqual(msg);
        expect(await deleteVisitHistoryMutation({ visitId })).toEqual(msg);
        expect(mockDocs.get(`visits/${visitId}`).status).toBe('contacted');
    });

    it('"todas trabalhadas" do território devolvido é recusado', async () => {
        mockDocs.delete(`visits/${visitId}`);
        expect(await markAllAddressesAsWorked({ shareId, userId: 'pubA', userName: 'Ana', territoryId: 'terrA' }))
            .toMatchObject(refused);
        expect(visits()).toHaveLength(0);
    });

    it('"todas trabalhadas" do mapa pula o território devolvido', async () => {
        mockDocs.delete(`visits/${visitId}`);
        expect(await markAllAddressesAsWorked({ shareId, userId: 'pubA', userName: 'Ana' }))
            .toMatchObject({ success: true, count: 1 });
        expect(visits().map(([, v]) => (v as any).addressId)).toEqual(['addrB']);
    });

    it.each(['SERVO', 'ANCIAO', 'ADMIN'])('%s da congregação também é bloqueado', async (role) => {
        const master = 'master@exemplo.test';
        const previous = process.env.NEXT_PUBLIC_MASTER_EMAIL;
        process.env.NEXT_PUBLIC_MASTER_EMAIL = master;
        try {
            mockDocs.set('users/cuida', { role, congregationId: 'congA' });
            (auth as any).currentUser = { uid: 'cuida', email: role === 'ADMIN' ? master : undefined };
            const msg = { success: false, message: RETURNED_CARD_MESSAGE };
            expect(await reg('A', { status: 'moved' })).toEqual(refused);
            expect(await deleteVisitByAddressAndShare('addrA', shareId)).toEqual(refused);
            expect(await updateVisitHistoryMutation({ visitId, notes: '', status: 'moved' })).toEqual(msg);
            expect(await deleteVisitHistoryMutation({ visitId })).toEqual(msg);
            expect(mockDocs.get(`visits/${visitId}`).status).toBe('contacted');
        } finally {
            if (previous === undefined) delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
            else process.env.NEXT_PUBLIC_MASTER_EMAIL = previous;
        }
    });

    it('o outro território do cartão segue normal', async () => {
        expect((await reg('B')).success).toBe(true);
    });

    it('retomado, volta a registrar e editar', async () => {
        expect((await give('terrA', true)).success).toBe(true);
        expect((await reg('A', { status: 'moved' })).success).toBe(true);
        expect((await updateVisitHistoryMutation({ visitId, notes: '', status: 'contacted' })).success).toBe(true);
    });
});

it('a tela dos endereços trava o território devolvido sozinho', () => {
    const page = readFileSync('app/share/preview/page.tsx', 'utf8');
    expect(page).toContain("setTerritoryReturned(type === 'territory' && mainData.visitStatus === 'completed')");
    expect(page).toContain("if (user && (cardStatus === 'completed' || territoryReturned)) {");
    const list = readFileSync('app/components/SharedListView.tsx', 'utf8');
    expect(list).toContain("const isReturned = listData?.status === 'completed';");
});

describe('passagem seguinte pelo mesmo link', () => {
    beforeEach(async () => { await newCard(30 * 24); });

    it('dias depois edita a visita anterior, sem criar outra nem mudar a data', async () => {
        const first = (await reg('A')).id as string;
        const at = mockDocs.get(`visits/${first}`).visitDate;
        jest.advanceTimersByTime(5 * 24 * HOUR);
        expect((await reg('A', { status: 'moved' })).id).toBe(first);
        expect(visits()).toHaveLength(1);
        expect(mockDocs.get(`visits/${first}`)).toMatchObject({ status: 'moved', visitDate: at });
    });

    it('outra pessoa tira o "não visitar" editando a visita que marcou', async () => {
        const first = (await reg('A', { status: 'doNotVisit' })).id as string;
        mockDocs.set('users/pubB', { role: 'PUBLICADOR', congregationId: 'congA' });
        login('pubB');
        expect(await reg('A', { userName: '' })).toMatchObject({ success: true, id: first, markHeld: false });
        expect(mockDocs.get('addresses/addrA')).toMatchObject({ visitStatus: 'contacted', doNotVisitVisitId: null });
    });
});
