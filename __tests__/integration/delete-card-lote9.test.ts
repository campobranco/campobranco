/**
 * Correções lote 9: apagar cartão limpa junto a designação do território e o retrato do link,
 * preserva a visita com o endereço escrito nela, e a permissão de mapas apaga cartão.
 * Roda o serviço real do app sob as regras.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/delete-card-lote9"
 */
import { assertFails, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore';
import { createSharedList, deleteSharedList } from '@/lib/services/shared_lists';
import { reportVisit } from '@/lib/services/visits';
import { canDeleteCard } from '@/lib/rbac';
import { buildRules, claims } from './helpers/rules';

const mockSession: { db?: any; currentUser: any } = { currentUser: null };
jest.mock('@/lib/firebase', () => ({
    get db() { return mockSession.db; },
    get auth() { return { currentUser: mockSession.currentUser }; },
}));
jest.mock('@/lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-card9',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const member = (role: string, maps?: object) =>
    ({ role, congregationId: 'congA', ...(maps ? { permissions: { maps } } : {}) });

beforeEach(async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A' },
            'users/servant': member('SERVO'),
            'users/editOnly': member('PUBLICADOR', { view: true, edit: true }),
            'users/deleteOnly': member('PUBLICADOR', { view: true, delete: true }),
            'users/viewCreate': member('PUBLICADOR', { view: true, create: true }),
            'users/pub': member('PUBLICADOR'),
        };
        for (const id of ['terrA', 'terrB']) {
            docs[`territories/${id}`] = { congregationId: 'congA', name: id, status: 'Disponível', assignedToUsers: [], activeLinkIds: [] };
            docs[`addresses/addr_${id}`] = { congregationId: 'congA', territoryId: id, street: 'Rua das Flores', number: '10' };
        }
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

afterEach(() => jest.restoreAllMocks());

function login(uid: string) {
    mockSession.db = env.authenticatedContext(uid, claims(uid)).firestore();
    mockSession.currentUser = { uid, ...claims(uid), emailVerified: true };
}

const admin = async <T,>(run: (db: any) => Promise<T>) => {
    let result!: T;
    await env.withSecurityRulesDisabled(async (ctx) => { result = await run(ctx.firestore()); });
    return result;
};
const read = (path: string) => admin(async db => (await getDoc(doc(db, path))).data());
const all = (name: string) => admin(async db => (await getDocs(collection(db, name))).docs.map(d => d.data()));

// Cartão de dois territórios gerado pelo app, com uma visita registrada pelo link
async function cardWithVisit() {
    login('servant');
    const card = await createSharedList({
        title: 'Cartão', type: 'territory', items: ['terrA', 'terrB'], congregationId: 'congA',
        assignedTo: 'pub', assignedName: 'Ana', territories: [{ id: 'terrA' }, { id: 'terrB' }],
    }) as { id: string };
    login('pub');
    expect(await reportVisit(card.id, { addressId: 'addr_terrA', territoryId: 'terrA', status: 'contacted', userName: 'Ana' }))
        .toMatchObject({ success: true });
    return card.id;
}

const expectCleaned = async (id: string) => {
    expect(await read(`shared_lists/${id}`)).toBeUndefined();
    expect(await all('shared_list_snapshots')).toEqual([]);
    for (const territory of ['terrA', 'terrB']) {
        expect(await read(`territories/${territory}`)).toMatchObject({
            status: 'Disponível', activeLinkIds: [], activeLinkId: null, assignedTo: null, assignedToUsers: [],
        });
    }
    expect(await all('visits')).toEqual([
        expect.objectContaining({ addressText: 'Rua das Flores, 10', status: 'contacted', userName: 'Ana' }),
    ]);
};

describe.each(['servant', 'editOnly', 'deleteOnly'])('%s apaga cartão', (uid) => {
    it('ativo: designação e retrato saem juntos, a visita fica com o endereço', async () => {
        const id = await cardWithVisit();
        expect((await all('shared_list_snapshots')).length).toBe(4);
        login(uid);
        expect(await deleteSharedList(id)).toEqual({ success: true });
        await expectCleaned(id);
    });

    it('devolvido: mesma limpeza', async () => {
        const id = await cardWithVisit();
        await admin(db => setDoc(doc(db, `shared_lists/${id}`), {
            status: 'completed', returnedAt: Timestamp.now(),
        }, { merge: true }));
        login(uid);
        expect(await deleteSharedList(id)).toEqual({ success: true });
        await expectCleaned(id);
    });
});

it.each(['viewCreate', 'pub'])('%s, mesmo responsável, não apaga e nada é limpo', async (uid) => {
    const id = await cardWithVisit();
    login(uid);
    expect((await deleteSharedList(id)).success).toBe(false);
    await assertFails(deleteDoc(doc(mockSession.db, `shared_lists/${id}`)));
    expect((await all('shared_list_snapshots')).length).toBe(4);
    expect(await read('territories/terrA')).toMatchObject({ status: 'Emprestado', assignedToUsers: ['pub'] });
});

it('a tela oferece a exclusão a quem as regras aceitam', () => {
    const card = { congregationId: 'congA', status: 'active', title: 'Cartão' };
    const viewer = { role: 'PUBLICADOR', congregationId: 'congA' };
    expect(canDeleteCard({ ...viewer, canEditMaps: true }, card)).toBe(true);
    expect(canDeleteCard({ ...viewer, canDeleteMaps: true }, card)).toBe(true);
    expect(canDeleteCard(viewer, card)).toBe(false);
});
