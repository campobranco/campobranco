/**
 * Testes unitários da sincronização bidirecional 1:1 entre Circuitos e Superintendentes de Circuito (SC).
 * Isola o Firestore em memória para validar as regras de negócio de lib/services/admin.ts.
 */

const mockStore: Record<string, Record<string, any>> = {
    circuits: {},
    users: {},
    congregations: {},
    shared_lists: {},
};

const makeDocRef = (col: string, id: string) => ({ __col: col, id, path: `${col}/${id}` });

const mockGetDoc = jest.fn(async (ref: { __col: string; id: string }) => {
    const data = mockStore[ref.__col]?.[ref.id];
    return {
        exists: () => data !== undefined,
        id: ref.id,
        ref,
        data: () => (data ? { ...data } : undefined),
    };
});

const mockGetDocs = jest.fn(async (q: any) => {
    const colName = q.__col || q;
    const entries = Object.entries(mockStore[colName] || {});
    const filtered = entries.filter(([, data]) => {
        if (!q.__filters) return true;
        return q.__filters.every((f: { field: string; value: any }) => data[f.field] === f.value);
    });
    return {
        empty: filtered.length === 0,
        size: filtered.length,
        docs: filtered.map(([id, data]) => ({
            id,
            ref: makeDocRef(colName, id),
            data: () => ({ ...data }),
        })),
    };
});

const mockSetDoc = jest.fn(async (ref: { __col: string; id: string }, data: any, opts?: { merge?: boolean }) => {
    const current = mockStore[ref.__col][ref.id] || {};
    mockStore[ref.__col][ref.id] = opts?.merge ? { ...current, ...data } : { ...data };
});

const mockUpdateDoc = jest.fn(async (ref: { __col: string; id: string }, data: any) => {
    const current = mockStore[ref.__col][ref.id] || {};
    mockStore[ref.__col][ref.id] = { ...current, ...data };
});

const mockDeleteDoc = jest.fn(async (ref: { __col: string; id: string }) => {
    delete mockStore[ref.__col][ref.id];
});

const mockWriteBatch = jest.fn(() => {
    const ops: Array<() => void> = [];
    return {
        set: (ref: { __col: string; id: string }, data: any, opts?: { merge?: boolean }) => {
            ops.push(() => {
                const current = mockStore[ref.__col][ref.id] || {};
                mockStore[ref.__col][ref.id] = opts?.merge ? { ...current, ...data } : { ...data };
            });
        },
        update: (ref: { __col: string; id: string }, data: any) => {
            ops.push(() => {
                const current = mockStore[ref.__col][ref.id] || {};
                mockStore[ref.__col][ref.id] = { ...current, ...data };
            });
        },
        delete: (ref: { __col: string; id: string }) => {
            ops.push(() => {
                delete mockStore[ref.__col][ref.id];
            });
        },
        commit: async () => {
            ops.forEach(op => op());
        },
    };
});

jest.mock('../lib/firebase', () => ({ db: {} }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('firebase/firestore', () => ({
    arrayUnion: (...items: string[]) => items,
    arrayRemove: (...items: string[]) => items,
    collection: jest.fn((_db: any, col: string) => ({ __col: col })),
    query: jest.fn((colObj: any, ...filters: any[]) => ({
        __col: colObj.__col,
        __filters: filters,
    })),
    where: jest.fn((field: string, _op: string, value: any) => ({ field, value })),
    doc: jest.fn((_db: any, col: string, id: string) => makeDocRef(col, id)),
    getDoc: (...args: any[]) => mockGetDoc(args[0]),
    getDocs: (...args: any[]) => mockGetDocs(args[0]),
    setDoc: (...args: any[]) => mockSetDoc(args[0], args[1], args[2]),
    updateDoc: (...args: any[]) => mockUpdateDoc(args[0], args[1]),
    deleteDoc: (...args: any[]) => mockDeleteDoc(args[0]),
    writeBatch: () => mockWriteBatch(),
}));

import {
    resolveRoleForScope,
    saveCircuit,
    deleteCircuit,
    updateUser,
} from '../lib/services/admin';

describe('Sincronização 1:1 Circuito <-> Superintendente de Circuito (SC)', () => {
    beforeEach(() => {
        mockStore.circuits = {};
        mockStore.users = {};
        mockStore.congregations = {};
        mockStore.shared_lists = {};
        jest.clearAllMocks();
    });

    it('resolveRoleForScope: SC precisa de circuito; ancião e servo, de congregação', () => {
        expect(resolveRoleForScope('SC', 'cong-1', null)).toBe('PUBLICADOR');
        expect(resolveRoleForScope('SC', null, 'SP-56')).toBe('SC');
        for (const role of ['ANCIAO', 'SERVO']) {
            expect(resolveRoleForScope(role, null, 'SP-56')).toBe('PUBLICADOR');
            expect(resolveRoleForScope(role, 'cong-1', null)).toBe(role);
        }
        expect(resolveRoleForScope('ADMIN', null, null)).toBe('ADMIN');
    });

    it('saveCircuit rejeita código fora do padrão XX-00, renomeação de código existente e associação de ADMIN', async () => {
        const invalidCode = await saveCircuit({ code: 'SP12' });
        expect(invalidCode.success).toBe(false);

        const renameAttempt = await saveCircuit({ id: 'SP-56', code: 'SP-57' });
        expect(renameAttempt.success).toBe(false);

        mockStore.users['admin-1'] = { name: 'Root', email: 'root@test.com', role: 'ADMIN' };
        const adminAttempt = await saveCircuit({ code: 'SP-56', overseerId: 'admin-1' });
        expect(adminAttempt.success).toBe(false);
        expect(mockStore.users['admin-1'].role).toBe('ADMIN');
    });

    it('saveCircuit associa usuário, designa o privilégio SC, transfere de circuito anterior e reverte SC substituído', async () => {
        mockStore.circuits['LS-04'] = {
            code: 'LS-04',
            region: 'Litoral',
            overseerId: 'u2',
            overseerName: 'Carlos',
            overseerEmail: 'carlos@test.com',
        };
        mockStore.circuits['SP-56'] = {
            code: 'SP-56',
            region: 'Interior',
            overseerId: 'u1',
            overseerName: 'João',
            overseerEmail: 'joao@test.com',
        };
        mockStore.users['u1'] = { name: 'João', email: 'joao@test.com', role: 'SC', circuitId: 'SP-56', congregationId: 'cong-a' };
        mockStore.users['u2'] = { name: 'Carlos', email: 'carlos@test.com', role: 'SC', circuitId: 'LS-04', congregationId: null };

        // Transfere u2 (de LS-04) para SP-56, substituindo u1
        const res = await saveCircuit({ id: 'SP-56', code: 'SP-56', region: 'Interior', overseerId: 'u2' });
        expect(res.success).toBe(true);

        // SP-56 agora aponta para u2
        expect(mockStore.circuits['SP-56'].overseerId).toBe('u2');
        expect(mockStore.users['u2'].role).toBe('SC');
        expect(mockStore.users['u2'].circuitId).toBe('SP-56');

        // LS-04 ficou sem superintendente
        expect(mockStore.circuits['LS-04'].overseerId).toBeNull();

        // u1 ficou sem circuito: volta a publicador, mesmo tendo congregação
        expect(mockStore.users['u1'].role).toBe('PUBLICADOR');
        expect(mockStore.users['u1'].circuitId).toBeNull();
        expect(mockStore.users['u1'].permissions).toEqual({});
    });

    it('deleteCircuit remove o circuito e reverte SC sem congregação para PUBLICADOR, mantendo ADMIN intacto', async () => {
        mockStore.circuits['SP-56'] = { code: 'SP-56', overseerId: 'u1' };
        mockStore.users['u1'] = { name: 'João', email: 'joao@test.com', role: 'SC', circuitId: 'SP-56', congregationId: null };
        mockStore.users['admin-1'] = { name: 'Admin', email: 'a@test.com', role: 'ADMIN', circuitId: 'SP-56' };

        const res = await deleteCircuit('SP-56');
        expect(res.success).toBe(true);
        expect(mockStore.circuits['SP-56']).toBeUndefined();
        expect(mockStore.users['u1'].role).toBe('PUBLICADOR');
        expect(mockStore.users['u1'].circuitId).toBeNull();
        expect(mockStore.users['admin-1'].role).toBe('ADMIN');
    });

    it('updateUser sincroniza designação e remoção do privilégio SC, sem tocar em circuits para usuários comuns', async () => {
        mockStore.circuits['SP-56'] = { code: 'SP-56', overseerId: 'u1', overseerName: 'João', overseerEmail: 'joao@test.com' };
        mockStore.users['u1'] = { name: 'João', email: 'joao@test.com', role: 'SC', circuitId: 'SP-56', congregationId: 'cong-1' };
        mockStore.users['u2'] = { name: 'Pedro', email: 'pedro@test.com', role: 'ANCIAO', congregationId: 'cong-1' };
        mockStore.users['u3'] = { name: 'Lucas', email: 'lucas@test.com', role: 'PUBLICADOR', congregationId: 'cong-1' };

        // Designar u2 como SC em SP-56 (substitui u1)
        const assignRes = await updateUser('u2', { name: 'Pedro', role: 'SC', congregationId: 'cong-1', circuitId: 'SP-56' });
        expect(assignRes.success).toBe(true);
        expect(mockStore.circuits['SP-56'].overseerId).toBe('u2');
        expect(mockStore.users['u1'].role).toBe('PUBLICADOR');
        expect(mockStore.users['u1'].circuitId).toBeNull();

        // Remover o privilégio SC de u2 (segue ANCIAO) -> limpa SP-56
        const removeRes = await updateUser('u2', { name: 'Pedro', role: 'ANCIAO', congregationId: 'cong-1', circuitId: null });
        expect(removeRes.success).toBe(true);
        expect(mockStore.circuits['SP-56'].overseerId).toBeNull();
        expect(mockStore.users['u2'].circuitId).toBeNull();

        // Editar usuário comum (PUBLICADOR -> SERVO) não deve tocar em circuits nem gravar circuitId
        jest.clearAllMocks();
        const normalRes = await updateUser('u3', { name: 'Lucas', role: 'SERVO', congregationId: 'cong-1' });
        expect(normalRes.success).toBe(true);
        expect(mockSetDoc).toHaveBeenCalledTimes(1);
        expect(mockWriteBatch).not.toHaveBeenCalled();
        expect(mockStore.users['u3'].circuitId).toBeUndefined();
    });
});
