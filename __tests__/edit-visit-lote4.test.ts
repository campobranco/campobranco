/**
 * Correções lote 4, editar visita: nome de quem visitou não troca sozinho; data e horário do
 * registro original se mantêm. Firestore em memória: exercita o código do cliente.
 */
import { readFileSync } from 'fs';
import { reportVisit } from '../lib/services/visits';
import { updateVisitHistoryMutation } from '../lib/contracts/mutations/visitMutations';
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

const ORIGINAL = '2026-12-01T13:45:27.123Z';
const LATER = '2026-12-20T18:00:00.000Z';
const login = (uid: string) => { (auth as any).currentUser = { uid }; };
const register = (userName: string, visitDate: string, status = 'contacted') =>
    reportVisit('card', { addressId: 'addr1', territoryId: 'terrA', status, userName, visitDate });
const visitDoc = (id: string) => mockDocs.get(`visits/${id}`);
const first = async (userName = 'Ana') => (await register(userName, ORIGINAL) as { id: string }).id;

beforeEach(() => {
    mockDocs.clear();
    login('pubA');
    mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
    mockDocs.set('users/pubB', { role: 'PUBLICADOR', congregationId: 'congA' });
    mockDocs.set('addresses/addr1', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' });
    mockDocs.set('shared_lists/card', { congregationId: 'congA', status: 'active', items: ['terrA'] });
});

describe('edição pelo link', () => {
    it('mantém data e horário do registro, na visita e no endereço', async () => {
        const id = await first();
        login('pubB');

        await register('Ana', LATER, 'moved');

        expect(visitDoc(id)).toMatchObject({ status: 'moved', visitDate: ORIGINAL, userId: 'pubA' });
        expect(mockDocs.get('addresses/addr1').lastVisitedAt).toBe(ORIGINAL);
    });

    it('sem nome informado, mantém o registrado', async () => {
        const id = await first();
        login('pubB');

        await register('', LATER);

        expect(visitDoc(id)).toMatchObject({ publisherName: 'Ana', userName: 'Ana' });
    });

    it('quem quiser pode trocar o nome', async () => {
        const id = await first();

        await register('Bia', LATER);

        expect(visitDoc(id)).toMatchObject({ publisherName: 'Bia', userName: 'Bia', visitDate: ORIGINAL });
    });
});

describe('edição pelo histórico', () => {
    it('não regrava a data, mesmo que a chamada mande uma', async () => {
        const id = await first();

        await updateVisitHistoryMutation({ visitId: id, status: 'moved', notes: 'x', visitDate: LATER } as any);

        expect(visitDoc(id)).toMatchObject({ status: 'moved', visitDate: ORIGINAL, publisherName: 'Ana' });
    });

    it('nome em branco mantém; nome novo troca', async () => {
        const id = await first();

        await updateVisitHistoryMutation({ visitId: id, status: 'moved', notes: '', publisherName: '' });
        expect(visitDoc(id).publisherName).toBe('Ana');

        await updateVisitHistoryMutation({ visitId: id, status: 'moved', notes: '', publisherName: 'Bia' });
        expect(visitDoc(id)).toMatchObject({ publisherName: 'Bia', userName: 'Bia' });
    });
});

describe('telas', () => {
    const source = (path: string) => readFileSync(path, 'utf8');

    it.each(['app/components/SharedListView.tsx', 'app/share/preview/page.tsx'])(
        '%s leva o nome registrado ao formulário', (path) => {
            const page = source(path);
            expect(page).toMatch(/publisherName: (result|visitRecord) \? \1\.publisherName \|\| \1\.userName \|\| '' : undefined/);
            expect(page).toContain('publisherName: data.revisitingName');
        });

    it('o formulário mostra o nome registrado antes do nome de quem edita', () => {
        const modal = source('app/components/VisitReportModal.tsx');
        expect(modal).toContain('useState(recordedName ?? myName)');
        expect(modal).toContain('recordedName === undefined && !publisherName');
    });

    it('"revisitando" leva o nome do campo, não o de quem edita', () => {
        const modal = source('app/components/VisitReportModal.tsx');
        expect(modal).toContain('const revisitingName = publisherName.trim();');
    });

    it('o histórico não tem campo para mudar a data', () => {
        const history = source('app/components/Dashboard/VisitsHistory.tsx');
        expect(history).not.toContain('datetime-local');
        expect(history).not.toContain('visitDate: isoDate');
    });
});
