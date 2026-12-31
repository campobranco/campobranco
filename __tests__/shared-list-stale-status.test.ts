/**
 * Link gerado não pode mostrar cobertura sem visita no ciclo atual: status antigo gravado no
 * retrato volta a 'none'; visitas do ciclo e "não visitar" ficam, e o histórico não é apagado.
 */
import { readFileSync } from 'fs';
import { createSharedList, getSharedListWithData } from '../lib/services/shared_lists';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();
let mockFromCache = false;
let mockVisitsDenied = false;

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
    return {
        doc: (_db: any, name: string, id: string) => ref(`${name}/${id}`),
        collection: (_db: any, name: string) => ({ name, filters: [] }),
        query: (col: any, ...parts: any[]) => ({ name: col.name, filters: parts.filter(Array.isArray) }),
        where: (field: string, op: string, value: any) => [field, op, value],
        getDoc: async (r: any) => snapshot(r.path),
        getDocs: async (q: any) => {
            if (mockVisitsDenied && q.name === 'visits') throw new Error('permission-denied');
            const docs = Array.from(mockDocs.keys())
                .filter(path => path.startsWith(`${q.name}/`))
                .filter(path => q.filters.every(([field, op, value]: any[]) => {
                    const current = mockDocs.get(path)[field];
                    return op === 'in' ? value.includes(current) : current === value;
                }))
                .map(snapshot);
            return { docs, empty: docs.length === 0, metadata: { fromCache: mockFromCache } };
        },
        writeBatch: () => ({
            update: (r: any, patch: any) => apply(r.path, patch),
            commit: async () => undefined,
        }),
        runTransaction: async (_db: any, run: any) => run({
            get: async (r: any) => snapshot(r.path),
            set: (r: any, data: any) => { mockDocs.set(r.path, data); },
            update: (r: any, patch: any) => apply(r.path, patch),
        }),
        serverTimestamp: () => new Date(),
        Timestamp: { fromDate: (d: Date) => ({ toDate: () => d }) },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('../lib/services/membership', () => ({ linkToCardCongregation: jest.fn() }));

const DAY = 86_400_000;
const signIn = (uid: string | null) => { (auth as any).currentUser = uid ? { uid } : null; };
const status = (addressId: string) => mockDocs.get(`shared_list_snapshots/terrA_${addressId}`).data.visitStatus;
const setStatus = (addressId: string, visitStatus: string) => {
    mockDocs.get(`shared_list_snapshots/terrA_${addressId}`).data.visitStatus = visitStatus;
};
const addVisit = (id: string, addressId: string, visitStatus: string, createdAt: Date) =>
    mockDocs.set(`visits/${id}`, { sharedListId: 'terrA', addressId, status: visitStatus, createdAt });

const generate = () => createSharedList({
    title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
    assignedTo: 'pubA', assignedName: 'Ana', territories: [{ id: 'terrA', name: 'A' }],
});
const list = () => mockDocs.get('shared_lists/terrA');
const open = async () => {
    const result = await getSharedListWithData('terrA', mockDocs.get('shared_lists/terrA').shareToken) as any;
    return Object.fromEntries(result.items.map((i: any) => [i.itemId, i.data.visitStatus]));
};

beforeEach(async () => {
    mockDocs.clear();
    mockFromCache = false;
    mockVisitsDenied = false;
    signIn('pubA');
    mockDocs.set('territories/terrA', { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] });
    mockDocs.set('addresses/addr1', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1', lat: 1, lng: 1 });
    mockDocs.set('addresses/addr2', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 2', lat: 1, lng: 1 });
    await generate();
    // Sobra de ciclo anterior: visita antiga no histórico e o status dela ainda no retrato
    addVisit('old', 'addr1', 'notContacted', new Date(Date.now() - 30 * DAY));
    setStatus('addr1', 'notContacted');
});

it('gerar de novo zera o status sem visita no ciclo, já para quem abre sem login', async () => {
    await generate();
    signIn(null);
    expect(await open()).toMatchObject({ addr1: 'none', addr2: 'none' });
    expect(mockDocs.has('visits/old')).toBe(true);
});

it('gerar de novo sem visita no ciclo zera também o progresso do cartão', async () => {
    list().progress = 50;
    const result = await generate() as any;
    expect(list().progress).toBe(0);
    expect(result.shareData.progress).toBe(0);
});

it('o progresso segue a tela: visita do ciclo e "não visitar" contam, inativo não', async () => {
    addVisit('now', 'addr2', 'contacted', new Date());
    setStatus('addr2', 'contacted');
    list().progress = 100;
    await generate();
    expect(list().progress).toBe(50);

    setStatus('addr1', 'doNotVisit');
    await generate();
    expect(list().progress).toBe(100);

    // Endereço novo entra na conta; o desativado sai
    mockDocs.set('addresses/addr3', { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 3' });
    mockDocs.get('shared_list_snapshots/terrA_addr1').data.isActive = false;
    await generate();
    expect(list().progress).toBe(50);
});

it('as regras aceitam o progresso na troca do link de cartão ativo', () => {
    const rules = readFileSync('firestore.rules', 'utf8');
    const branch = rules.slice(rules.indexOf('// Gerar de novo o link de um cartão ativo'), rules.indexOf('// Gerar para outra pessoa'));
    expect(branch).toMatch(/hasOnly\(\[[^\]]*'progress'/);
});

it('sem ler as visitas, status e progresso ficam como estão', async () => {
    mockVisitsDenied = true;
    list().progress = 50;
    await generate();
    expect(status('addr1')).toBe('notContacted');
    expect(list().progress).toBe(50);
});

it('abrir o link com login mostra 0 de 2 e corrige o retrato', async () => {
    expect(await open()).toMatchObject({ addr1: 'none', addr2: 'none' });
    expect(status('addr1')).toBe('none');
    expect(mockDocs.has('visits/old')).toBe(true);
});

it('gerar de novo mantém o andamento com visita no ciclo atual', async () => {
    addVisit('now', 'addr2', 'contacted', new Date());
    setStatus('addr2', 'contacted');
    await generate();
    expect(status('addr2')).toBe('contacted');
    expect(await open()).toMatchObject({ addr1: 'none', addr2: 'contacted' });
});

it('"não visitar" fica mesmo sem visita no ciclo', async () => {
    setStatus('addr2', 'doNotVisit');
    await generate();
    expect(await open()).toMatchObject({ addr2: 'doNotVisit' });
});

it('sem login o retrato não é reescrito', async () => {
    signIn(null);
    expect(await open()).toMatchObject({ addr1: 'notContacted' });
    expect(status('addr1')).toBe('notContacted');
});

it('visitas vindas do cache podem estar incompletas: nada é zerado', async () => {
    mockFromCache = true;
    list().progress = 50;
    await generate();
    await open();
    expect(status('addr1')).toBe('notContacted');
    expect(list().progress).toBe(50);
});
