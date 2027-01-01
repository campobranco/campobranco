/**
 * Matriz de permissões, lote 5 (cliente): validade escolhida, devolução com 24h,
 * o que vai para o snapshot público e o token nos links copiados.
 */
import {
    createSharedList, getSharedListWithData, processSharedListAction, returnExpiredTerritoryAssignments,
} from '../lib/services/shared_lists';
import { sharePath } from '../lib/utils/shareLink';

const mockDocs = new Map<string, any>();

jest.mock('firebase/firestore', () => {
    const ref = (path: string) => ({ path, id: path.split('/')[1] });
    const snapshot = (path: string) => ({
        ref: ref(path),
        id: path.split('/')[1],
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    const apply = (path: string, patch: any) => {
        const next = { ...mockDocs.get(path) };
        Object.entries(patch).forEach(([key, value]) => {
            const [root, sub] = key.split('.');
            next[root] = sub ? { ...next[root], [sub]: value } : value;
        });
        mockDocs.set(path, next);
    };
    const getDocs = async (q: any) => {
        const docs = Array.from(mockDocs.keys())
            .filter(path => path.startsWith(`${q.name}/`))
            .filter(path => q.filters.every(([field, op, value]: any[]) => {
                const current = mockDocs.get(path)[field];
                if (op === 'in') return value.includes(current);
                if (op === '<=') return !!current && current.toDate() <= value.toDate();
                return current === value;
            }))
            .map(snapshot);
        return { docs, empty: docs.length === 0 };
    };
    return {
        doc: (_db: any, name: string, id: string) => ref(`${name}/${id}`),
        collection: (_db: any, name: string) => ({ name, filters: [] }),
        query: (col: any, ...parts: any[]) => ({ name: col.name, filters: parts.filter(Array.isArray) }),
        where: (field: string, op: string, value: any) => [field, op, value],
        limit: () => null,
        orderBy: () => null,
        getDoc: async (r: any) => snapshot(r.path),
        getDocs,
        updateDoc: async (r: any, patch: any) => apply(r.path, patch),
        writeBatch: () => ({
            update: (r: any, patch: any) => apply(r.path, patch),
            set: (r: any, data: any) => { mockDocs.set(r.path, data); },
            delete: (r: any) => { mockDocs.delete(r.path); },
            commit: async () => undefined,
        }),
        runTransaction: async (_db: any, run: any) => run({
            get: async (r: any) => snapshot(r.path),
            set: (r: any, data: any) => { mockDocs.set(r.path, data); },
            update: (r: any, patch: any) => apply(r.path, patch),
        }),
        serverTimestamp: () => 'NOW',
        Timestamp: { fromDate: (d: Date) => ({ toDate: () => d }) },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('../lib/services/membership', () => ({ linkToCardCongregation: jest.fn() }));

const HOUR = 3_600_000;
const at = (hoursFromNow: number) => {
    const date = new Date(Date.now() + hoursFromNow * HOUR);
    return { toDate: () => date };
};
const hoursLeft = (value: any) => (value.toDate().getTime() - Date.now()) / HOUR;

const list = () => mockDocs.get('shared_lists/terrA');
const territory = () => mockDocs.get('territories/terrA');
const territorySnapshot = () => mockDocs.get('shared_list_snapshots/terrA_terrA').data;

const generate = (expiresInHours?: number | null) => createSharedList({
    title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
    assignedTo: 'pubA', assignedName: 'Ana', expiresInHours, territories: [{ id: 'terrA', name: 'A' }],
});
const actor = { userId: 'pubA', userName: 'Ana', currentUserRole: 'PUBLICADOR' };
const returnMap = () => processSharedListAction('terrA', 'returnMap', actor);
const takeBack = () => processSharedListAction('terrA', 'returnTerritory', { ...actor, territoryId: 'terrA', undo: true });

beforeEach(() => {
    mockDocs.clear();
    mockDocs.set('territories/terrA', { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] });
    mockDocs.set('addresses/addrA', {
        congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1', number: '10', observations: 'portão azul',
        googleMapsLink: 'https://maps.google.com/?q=1,2', lat: 1, lng: 2, visitStatus: 'contacted',
        notes: 'conversa na porta', lastVisitedAt: '2026-12-01T10:00:00Z', lastVisitedBy: 'pubB',
        revisitingBy: 'Bia', isRevisiting: true, linkProof: { listId: 'x' },
    });
});

describe('1. validade é escolha de quem gera', () => {
    it.each([7, 14, 30])('%i dias', async (days) => {
        await generate(days * 24);
        expect(hoursLeft(list().expiresAt)).toBeCloseTo(days * 24, 1);
    });

    it('nunca expira: sem validade, o link abre', async () => {
        await generate(null);
        expect(list().expiresAt).toBeNull();
        expect((await getSharedListWithData('terrA', list().shareToken)).success).toBe(true);
    });

    it('vencido não abre', async () => {
        await generate(24);
        list().expiresAt = at(-1);
        expect(await getSharedListWithData('terrA', list().shareToken)).toMatchObject({ success: false, status: 410 });
    });

    it('a devolução automática libera o território sem reabrir o link vencido', async () => {
        await generate(24);
        list().expiresAt = at(-1);
        expect((await returnExpiredTerritoryAssignments('congA')).processedCount).toBe(1);
        expect(territory().status).toBe('Disponível');
        expect(list().status).toBe('completed');
        expect(hoursLeft(list().expiresAt)).toBeLessThan(0);
        expect((await takeBack()).success).toBe(false);
    });
});

describe('2. devolução: 24h para pegar de volta', () => {
    it('devolver o mapa dá 24h e marca o território como devolvido', async () => {
        await generate(7 * 24);
        expect((await returnMap()).success).toBe(true);
        expect(hoursLeft(list().expiresAt)).toBeCloseTo(24, 1);
        expect(territorySnapshot().visitStatus).toBe('completed');
        expect((await getSharedListWithData('terrA', list().shareToken)).success).toBe(true);
    });

    it('dentro da janela pega de volta, com a validade escolhida', async () => {
        await generate(7 * 24);
        await returnMap();
        expect((await takeBack()).success).toBe(true);
        expect(list()).toMatchObject({ status: 'active', returnedAt: null });
        expect(hoursLeft(list().expiresAt)).toBeCloseTo(7 * 24, 1);
        expect(territory()).toMatchObject({ status: 'Emprestado', assignedToUsers: ['pubA'] });
    });

    it('link sem validade volta sem validade', async () => {
        await generate(null);
        await returnMap();
        await takeBack();
        expect(list().expiresAt).toBeNull();
    });

    it('validade que venceu durante a janela: vale até o fim das 24h', async () => {
        await generate(7 * 24);
        await returnMap();
        list().expiresAtBeforeReturn = at(-1);
        expect((await takeBack()).success).toBe(true);
        expect(hoursLeft(list().expiresAt)).toBeCloseTo(24, 1);
    });

    it('depois das 24h não abre nem volta', async () => {
        await generate();
        await returnMap();
        list().expiresAt = at(-1);
        expect((await getSharedListWithData('terrA', list().shareToken)).success).toBe(false);
        expect((await takeBack()).success).toBe(false);
        expect(list().status).toBe('completed');
        expect(territory().status).toBe('Disponível');
    });
});

describe('3. o snapshot público não leva histórico de visita', () => {
    it('leva endereço e navegação, sem anotação, autor nem data de visita', async () => {
        await generate();
        const { data } = mockDocs.get('shared_list_snapshots/terrA_addrA');
        expect(data).toMatchObject({
            street: 'Rua 1', number: '10', observations: 'portão azul', lat: 1, lng: 2,
            googleMapsLink: 'https://maps.google.com/?q=1,2', visitStatus: 'none', isRevisiting: true,
        });
        for (const field of ['notes', 'lastVisitedAt', 'lastVisitedBy', 'revisitingBy', 'linkProof']) {
            expect(data).not.toHaveProperty(field);
        }
    });
});

describe('5. link copiado pelo app abre', () => {
    it('leva o token da designação', async () => {
        await generate();
        expect(sharePath('terrA', list().shareToken)).toBe(`/share/?id=terrA&t=${list().shareToken}`);
        expect(sharePath('antigo')).toBe('/share/?id=antigo');
    });
});
