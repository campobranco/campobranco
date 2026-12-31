/**
 * Matriz de permissões, lote 3: perda de escopo no cliente (lib/services/admin.ts).
 * Firestore em memória; as fronteiras de regra ficam em integration/firestore-rules-lote3.
 */

const mockStore: Record<string, Record<string, any>> = {};

const mockRef = (col: string, id: string) => ({ col, id });
const mockWrite = (ref: { col: string; id: string }, data: any, merge = true) => {
    mockStore[ref.col] ??= {};
    for (const [field, value] of Object.entries<any>(data)) {
        if (!value?.__union && !value?.__remove) continue;
        const before: string[] = mockStore[ref.col][ref.id]?.[field] || [];
        data = { ...data, [field]: value.__union
            ? Array.from(new Set([...before, ...value.__union]))
            : before.filter(item => !value.__remove.includes(item)) };
    }
    mockStore[ref.col][ref.id] = merge ? { ...mockStore[ref.col][ref.id], ...data } : { ...data };
};
const mockRemove = (ref: { col: string; id: string }) => { delete mockStore[ref.col]?.[ref.id]; };

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: { email: 'master@example.com', emailVerified: true } } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('firebase/firestore', () => ({
    arrayUnion: (...items: string[]) => ({ __union: items }),
    arrayRemove: (...items: string[]) => ({ __remove: items }),
    collection: (_db: unknown, col: string) => ({ col, filters: [] }),
    where: (field: string, _op: string, value: unknown) => ({ field, value }),
    query: (base: { col: string }, ...filters: unknown[]) => ({ col: base.col, filters }),
    doc: (_db: unknown, col: string, id: string) => mockRef(col, id),
    getDoc: async (ref: { col: string; id: string }) => {
        const data = mockStore[ref.col]?.[ref.id];
        return { exists: () => data !== undefined, data: () => data && { ...data } };
    },
    getDocFromServer: async (ref: { col: string; id: string }) => {
        const data = mockStore[ref.col]?.[ref.id];
        return { exists: () => data !== undefined, data: () => data && { ...data } };
    },
    getDocs: async (q: { col: string; filters: { field: string; value: unknown }[] }) => {
        const docs = Object.entries(mockStore[q.col] || {})
            .filter(([, data]) => q.filters.every(f => data[f.field] === f.value))
            .map(([id, data]) => ({ id, ref: mockRef(q.col, id), data: () => ({ ...data }) }));
        return { empty: docs.length === 0, size: docs.length, docs };
    },
    setDoc: async (ref: any, data: any, opts?: { merge?: boolean }) => mockWrite(ref, data, !!opts?.merge),
    updateDoc: async (ref: any, data: any) => mockWrite(ref, data),
    deleteDoc: async (ref: any) => mockRemove(ref),
    writeBatch: () => {
        const ops: (() => void)[] = [];
        return {
            set: (ref: any, data: any) => ops.push(() => mockWrite(ref, data)),
            update: (ref: any, data: any) => ops.push(() => mockWrite(ref, data)),
            delete: (ref: any) => ops.push(() => mockRemove(ref)),
            commit: async () => ops.forEach(op => op()),
        };
    },
}));

import { deleteCircuit, deleteCongregation, saveCongregation, updateUser } from '../lib/services/admin';

const PERMISSIONS = { members: { manage: true } };
const member = (role: string, extra: object = {}) =>
    ({ role, roles: [role], congregationId: 'congA', circuitCode: 'SP-01', permissions: PERMISSIONS, ...extra });
const publisher = { role: 'PUBLICADOR', roles: ['PUBLICADOR'], permissions: {} };

beforeEach(() => {
    process.env.NEXT_PUBLIC_MASTER_EMAIL = 'master@example.com';
    for (const key of Object.keys(mockStore)) delete mockStore[key];
    mockStore.circuits = { 'SP-01': { code: 'SP-01' } };
    mockStore.congregations = { congA: { name: 'A', circuitCode: 'SP-01' } };
    mockStore.users = {
        elder: member('ANCIAO'),
        servant: member('SERVO'),
        sc: { role: 'SC', circuitId: 'SP-01', congregationId: 'congA' },
    };
});

describe('perda de escopo ao editar o usuário', () => {
    it.each(['elder', 'servant'])('desvincular %s devolve a publicador e apaga o privilégio antigo', async (uid) => {
        const res = await updateUser(uid, { congregationId: null, circuitCode: null });
        expect(res).toMatchObject({ success: true, role: 'PUBLICADOR' });
        expect(mockStore.users[uid]).toMatchObject({ ...publisher, congregationId: null });
    });

    it('SC sem congregação mantém o privilégio', async () => {
        const res = await updateUser('sc', { congregationId: null });
        expect(res).toMatchObject({ success: true, role: 'SC' });
        expect(mockStore.users.sc.circuitId).toBe('SP-01');
    });

    it('SC sem circuito volta a publicador, com o circuito herdado da congregação', async () => {
        const res = await updateUser('sc', { role: 'SC', circuitId: null });
        expect(res).toMatchObject({ success: true, role: 'PUBLICADOR' });
        expect(mockStore.users.sc).toMatchObject({ ...publisher, circuitId: null, circuitCode: 'SP-01' });
    });
});

describe('excluir congregação', () => {
    it('segunda exclusão do mesmo id é sucesso', async () => {
        expect(await deleteCongregation('congA', true)).toEqual({ success: true });
        expect(await deleteCongregation('congA', true)).toEqual({ success: true, alreadyDeleted: true });
    });

    it('sem force, membro dentro bloqueia', async () => {
        const res = await deleteCongregation('congA');
        expect(res).toMatchObject({ success: false, code: 'HAS_RELATIONS' });
        expect(mockStore.congregations.congA).toBeDefined();
    });

    it('SC de passagem não bloqueia a congregação vazia e mantém o privilégio', async () => {
        delete mockStore.users.elder;
        delete mockStore.users.servant;
        expect(await deleteCongregation('congA')).toEqual({ success: true });
        expect(mockStore.users.sc).toMatchObject({ role: 'SC', circuitId: 'SP-01', congregationId: null });
    });

    it('com force, desvincula em vez de excluir a conta, e remove o privilégio', async () => {
        expect(await deleteCongregation('congA', true)).toEqual({ success: true });
        for (const uid of ['elder', 'servant']) {
            expect(mockStore.users[uid]).toMatchObject({ ...publisher, congregationId: null, circuitCode: null });
        }
        expect(mockStore.users.sc.role).toBe('SC');
    });
});

describe('circuito', () => {
    it('não exclui circuito com congregação', async () => {
        const res = await deleteCircuit('SP-01');
        expect(res.success).toBe(false);
        expect(mockStore.circuits['SP-01']).toBeDefined();
        expect(mockStore.users.sc.role).toBe('SC');
    });

    it('excluir o circuito não remove o privilégio de quem não é SC', async () => {
        mockStore.congregations = {};
        mockStore.users.elder.circuitId = 'SP-01';
        expect(await deleteCircuit('SP-01')).toEqual({ success: true });
        expect(mockStore.users.elder).toMatchObject({ role: 'ANCIAO', circuitId: null });
        expect(mockStore.users.sc.role).toBe('PUBLICADOR');
    });

    it('não grava congregação sem circuito', async () => {
        const res = await saveCongregation({ id: 'nova', name: 'Nova', circuitCode: '' });
        expect(res.success).toBe(false);
        expect(mockStore.congregations.nova).toBeUndefined();
    });

    it('trocar o circuito da congregação leva os membros junto', async () => {
        await saveCongregation({ id: 'congA', name: 'A', circuitCode: 'SP-02' });
        expect(mockStore.users.elder.circuitCode).toBe('SP-02');
        expect(mockStore.users.servant.circuitCode).toBe('SP-02');
    });
});
