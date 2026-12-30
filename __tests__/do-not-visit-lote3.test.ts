/**
 * Correções lote 3, "não visitar": outra visita não sobrepõe a marcação; editar ou excluir a
 * visita que marcou a remove. Firestore em memória: exercita o código do cliente.
 */
import { readFileSync } from 'fs';
import { reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked, clearDoNotVisitFromCards } from '../lib/services/visits';
import { updateVisitHistoryMutation, deleteVisitHistoryMutation } from '../lib/contracts/mutations/visitMutations';
import { cardVisitStatus, madeTheMark } from '../lib/utils/doNotVisit';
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

const login = (uid: string) => { (auth as any).currentUser = { uid }; };
const address = () => mockDocs.get('addresses/addr1');
const onCard = (listId: string) => mockDocs.get(`shared_list_snapshots/${listId}_addr1`).data.visitStatus;
const snapshot = (listId: string) => ({
    sharedListId: listId, itemId: 'addr1', type: 'address', congregationId: 'congA',
    data: { street: 'Rua 1', territoryId: 'terrA', visitStatus: 'none' },
});
const report = (listId: string, status: string) =>
    reportVisit(listId, { addressId: 'addr1', territoryId: 'terrA', status, userName: 'Ana' });
const edit = (visitId: string, status: string) => updateVisitHistoryMutation({ visitId, status, notes: '' });
const mark = async () => (await report('cardA', 'doNotVisit') as { id: string }).id;

beforeEach(() => {
    mockDocs.clear();
    login('pubA');
    mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
    mockDocs.set('addresses/addr1', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' });
    for (const id of ['cardA', 'cardB']) {
        mockDocs.set(`shared_lists/${id}`, { congregationId: 'congA', status: 'active', items: ['terrA'] });
        mockDocs.set(`shared_list_snapshots/${id}_addr1`, snapshot(id));
    }
});

describe('outra visita no mesmo endereço não sobrepõe', () => {
    it('registro por outro cartão fica no histórico e mantém a marcação', async () => {
        const markedBy = await mark();

        const result = await report('cardB', 'contacted');

        expect(result).toMatchObject({ success: true, markHeld: true });
        expect(mockDocs.get(`visits/${(result as { id: string }).id}`).status).toBe('contacted');
        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', doNotVisitVisitId: markedBy });
        expect(onCard('cardB')).toBe('doNotVisit');
    });

    it('excluir a outra visita não remove a marcação', async () => {
        await mark();
        await report('cardB', 'contacted');

        const result = await deleteVisitByAddressAndShare('addr1', 'cardB');

        expect(result).toMatchObject({ success: true, markHeld: true });
        expect(address().visitStatus).toBe('doNotVisit');
        expect(onCard('cardB')).toBe('doNotVisit');
    });

    it('editar ou excluir a outra visita pelo histórico não mexe no endereço', async () => {
        await mark();
        const other = (await report('cardB', 'contacted') as { id: string }).id;

        expect((await edit(other, 'moved')).success).toBe(true);
        expect((await deleteVisitHistoryMutation({ visitId: other })).success).toBe(true);

        expect(address().visitStatus).toBe('doNotVisit');
    });

    it('marcação feita no cadastro não sai por visita nenhuma', async () => {
        Object.assign(address(), { visitStatus: 'doNotVisit', doNotVisitVisitId: null });
        const id = (await report('cardA', 'doNotVisit') as { id: string }).id;

        await report('cardA', 'contacted');
        await edit(id, 'moved');
        await deleteVisitByAddressAndShare('addr1', 'cardA');

        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', doNotVisitVisitId: null });
    });

    it('a marcação do cartão prevalece sobre o resultado das outras visitas', () => {
        expect(cardVisitStatus('doNotVisit', 'contacted')).toBe('doNotVisit');
        expect(cardVisitStatus('none', 'contacted')).toBe('contacted');
        expect(cardVisitStatus(undefined, undefined)).toBe('none');
    });

    it('"todas trabalhadas" não troca a visita que marcou', async () => {
        const markedBy = await mark();
        mockDocs.get('shared_list_snapshots/cardA_addr1').data.visitStatus = 'none';

        await markAllAddressesAsWorked({ shareId: 'cardA', userId: 'pubA', userName: 'Ana' });

        expect(mockDocs.get(`visits/${markedBy}`).status).toBe('doNotVisit');
    });
});

describe('editar ou excluir a visita que marcou remove', () => {
    // O outro cartão copiou a marcação ao ser gerado depois dela
    const markAndCopy = async () => {
        const id = await mark();
        mockDocs.get('shared_list_snapshots/cardB_addr1').data.visitStatus = 'doNotVisit';
        return id;
    };
    const expectCleared = (status: string | null) => {
        expect(address()).toMatchObject({ visitStatus: status, doNotVisitVisitId: null });
        expect(onCard('cardA')).toBe(status || 'none');
        expect(onCard('cardB')).toBe('none');
    };

    it('novo registro pelo mesmo cartão (edita a mesma visita)', async () => {
        await markAndCopy();
        expect(await report('cardA', 'contacted')).toMatchObject({ markHeld: false });
        expectCleared('contacted');
    });

    it('exclusão pelo cartão', async () => {
        await markAndCopy();
        expect(await deleteVisitByAddressAndShare('addr1', 'cardA')).toMatchObject({ markHeld: false });
        expectCleared(null);
    });

    it('edição pelo histórico', async () => {
        expect((await edit(await markAndCopy(), 'moved')).success).toBe(true);
        expectCleared('moved');
    });

    it('exclusão pelo histórico', async () => {
        expect((await deleteVisitHistoryMutation({ visitId: await markAndCopy() })).success).toBe(true);
        expectCleared(null);
    });

    it('marcação anterior ao campo sai pela visita "não visitar"', async () => {
        const id = await mark();
        delete address().doNotVisitVisitId;

        await edit(id, 'contacted');

        expect(address().visitStatus).toBe('contacted');
        expect(madeTheMark({ visitStatus: 'doNotVisit' }, 'x', 'contacted')).toBe(false);
    });

    it('editar uma visita para "não visitar" passa a ser ela a marcação', async () => {
        const id = (await report('cardA', 'contacted') as { id: string }).id;

        await edit(id, 'doNotVisit');

        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', doNotVisitVisitId: id });
        expect(onCard('cardA')).toBe('doNotVisit');
    });
});

describe('desativar é de quem cuida dos territórios', () => {
    const page = readFileSync('app/my-maps/address/page.tsx', 'utf8');

    it('botão e caixa do cadastro seguem caresForCongregation', () => {
        expect(page).toContain("addr.visitStatus === 'doNotVisit' && caresForTerritories && (");
        expect(page).toContain("disabled={!caresForTerritories && addresses.find(a => a.id === editingId)?.visitStatus === 'doNotVisit'}");
    });

    it('desativada, os cartões que a copiaram deixam de mostrá-la', async () => {
        mockDocs.get('shared_list_snapshots/cardB_addr1').data.visitStatus = 'doNotVisit';

        await clearDoNotVisitFromCards('addr1', 'congA');

        expect(onCard('cardB')).toBe('none');
    });
});
