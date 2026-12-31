/**
 * Correções lote 5, validade do link: gerar de novo substitui o anterior com a validade
 * escolhida; padrão 30 dias; nunca expira só de propósito.
 */
import { readFileSync } from 'fs';
import { createSharedList, getSharedListWithData } from '../lib/services/shared_lists';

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
const hoursLeft = (value: any) => (value.toDate().getTime() - Date.now()) / HOUR;
const list = () => mockDocs.get('shared_lists/terrA');
const addressSnapshot = () => mockDocs.get('shared_list_snapshots/terrA_addrA');
const generate = (extra: object = {}) => createSharedList({
    title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
    assignedTo: 'pubA', assignedName: 'Ana', territories: [{ id: 'terrA', name: 'A' }], ...extra,
}) as Promise<any>;

beforeEach(() => {
    mockDocs.clear();
    mockDocs.set('territories/terrA', { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] });
    mockDocs.set('addresses/addrA', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' });
});

describe('padrão de 30 dias', () => {
    it('sem informar a validade, vale 30 dias', async () => {
        await generate();
        expect(hoursLeft(list().expiresAt)).toBeCloseTo(30 * 24, 1);
        expect(hoursLeft(addressSnapshot().ttlExpiresAt)).toBeCloseTo(30 * 24, 1);
    });

    it('nunca expira só pedindo', async () => {
        await generate({ expiresInHours: null });
        expect(list().expiresAt).toBeNull();
    });

    it('a tela começa em 30 dias e manda null para nunca expira', () => {
        const page = readFileSync('app/share-setup/page.tsx', 'utf8');
        expect(page).toContain("useState('30d')");
        expect(page).toContain('/ (1000 * 60 * 60) : null,');
    });
});

describe('gerar de novo substitui o link do cartão ativo', () => {
    it('vale a nova validade e o link antigo para de abrir', async () => {
        await generate({ expiresInHours: null });
        const old = list().shareToken;

        const result = await generate({ expiresInHours: 7 * 24 });

        expect(hoursLeft(list().expiresAt)).toBeCloseTo(7 * 24, 1);
        expect(hoursLeft(addressSnapshot().ttlExpiresAt)).toBeCloseTo(7 * 24, 1);
        expect(result.shareData.shareToken).toBe(list().shareToken);
        expect(list().shareToken).not.toBe(old);
        expect(await getSharedListWithData('terrA', old)).toMatchObject({ success: false, status: 410 });
        expect((await getSharedListWithData('terrA', list().shareToken)).success).toBe(true);
    });

    it('o trabalho continua: responsável, ciclo, progresso e andamento', async () => {
        await generate();
        list().progress = 100;
        list().assignedAt = 'ANTES';
        addressSnapshot().data.visitStatus = 'contacted';
        mockDocs.set('visits/v1', { sharedListId: 'terrA', addressId: 'addrA', status: 'contacted' });

        await generate();

        expect(list()).toMatchObject({ status: 'active', assignedTo: 'pubA', progress: 100, assignedAt: 'ANTES' });
        expect(addressSnapshot().data.visitStatus).toBe('contacted');
    });

    it('endereço cadastrado depois entra no link novo', async () => {
        await generate();
        mockDocs.set('addresses/addrB', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 2' });

        await generate();

        expect(mockDocs.get('shared_list_snapshots/terrA_addrB').data.street).toBe('Rua 2');
    });

    it('link vencido volta a abrir com a validade escolhida', async () => {
        await generate({ expiresInHours: 24 });
        list().expiresAt = { toDate: () => new Date(Date.now() - HOUR) };

        await generate({ expiresInHours: 14 * 24 });

        expect((await getSharedListWithData('terrA', list().shareToken)).success).toBe(true);
    });

    it('cartão sem responsável recebe quem foi escolhido', async () => {
        await generate({ assignedTo: '', assignedName: '' });

        await generate();

        expect(list()).toMatchObject({ assignedTo: 'pubA', assignedName: 'Ana' });
        expect(mockDocs.get('territories/terrA').assignedToUsers).toEqual(['pubA']);
    });

    it('a mesma pessoa, ou ninguém escolhido, continua no mesmo ciclo', async () => {
        await generate();
        list().assignedAt = 'ANTES';

        await generate({ assignedTo: '', assignedName: '' });

        expect(list()).toMatchObject({ assignedTo: 'pubA', assignedName: 'Ana', assignedAt: 'ANTES' });
        expect(mockDocs.has('shared_lists/terrA__h_v1')).toBe(false);
    });
});

describe('gerar para outra pessoa encerra o cartão e começa outro', () => {
    beforeEach(async () => {
        await generate();
        Object.assign(list(), { assignedAt: 'ANTES', createdAt: 'ANTES', updatedAt: 'ONTEM', progress: 40 });
        addressSnapshot().data.visitStatus = 'contacted';
    });

    const swap = () => generate({ assignedTo: 'pubB', assignedName: 'Bia' });

    it('o anterior fica registrado para o S-13, encerrado no dia da troca', async () => {
        await swap();

        expect(mockDocs.get('shared_lists/terrA__h_v1')).toMatchObject({
            status: 'archived', assignedTo: 'pubA', assignedName: 'Ana',
            assignedAt: 'ANTES', createdAt: 'ANTES', returnedAt: 'NOW', progress: 40,
        });
    });

    it('o novo começa na troca, só para frente, com outro link', async () => {
        const old = list().shareToken;

        const result = await swap();

        expect(list()).toMatchObject({
            status: 'active', assignedTo: 'pubB', assignedName: 'Bia',
            assignedAt: 'NOW', createdAt: 'NOW', progress: 0, returnedAt: null,
        });
        expect(addressSnapshot().data.visitStatus).toBe('none');
        expect(result.shareData.shareToken).not.toBe(old);
        expect(await getSharedListWithData('terrA', old)).toMatchObject({ success: false });
    });

    it('o território passa para a pessoa escolhida', async () => {
        await swap();
        expect(mockDocs.get('territories/terrA')).toMatchObject({ assignedTo: 'pubB', assignedToUsers: ['pubB'] });
    });

    it('quem tem outro cartão ativo do mesmo território continua nele', async () => {
        mockDocs.set('shared_lists/terrA_terrB', { status: 'active', assignedTo: 'pubA', items: ['terrA', 'terrB'] });
        mockDocs.get('territories/terrA').activeLinkIds.push('terrA_terrB');

        await swap();

        expect(mockDocs.get('territories/terrA').assignedToUsers).toEqual(['pubA', 'pubB']);
    });
});
