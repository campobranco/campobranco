/**
 * Correção do lote 5: gerar o link para outra pessoa encerra o cartão atual (S-13) e começa
 * outro. Roda o serviço real do app sob as regras.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/swap-responsible-lote5"
 */
import { assertFails, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { arrayRemove, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { createSharedList } from '@/lib/services/shared_lists';
import { buildRules, claims } from './helpers/rules';

let mockDb: any;
jest.mock('@/lib/firebase', () => ({
    get db() { return mockDb; },
    auth: {},
}));
jest.mock('@/lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-swap5',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const STARTED = Timestamp.fromMillis(Date.now() - 5 * 86_400_000);

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A' },
            'users/servantA': { role: 'SERVO', congregationId: 'congA' },
            'users/linksA': { role: 'PUBLICADOR', congregationId: 'congA', permissions: { links: { create: true } } },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'territories/terrA': {
                congregationId: 'congA', status: 'Emprestado', assignedTo: 'pubA',
                assignedToUsers: ['pubA'], activeLinkIds: ['terrA'], activeLinkId: 'terrA',
            },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
            'shared_lists/terrA': {
                congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'], status: 'active',
                assignedTo: 'pubA', assignedName: 'Ana', shareToken: 'antigo', version: 1,
                createdAt: STARTED, assignedAt: STARTED, updatedAt: STARTED, expiresAt: null,
            },
            'shared_list_snapshots/terrA_addrA': {
                sharedListId: 'terrA', congregationId: 'congA', itemId: 'addrA', type: 'address',
                data: { street: 'Rua 1', visitStatus: 'contacted' },
            },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const read = async (path: string) => {
    let data: any;
    await env.withSecurityRulesDisabled(async (ctx) => {
        data = (await getDoc(doc(ctx.firestore(), path))).data();
    });
    return data;
};

it.each(['servantA', 'linksA'])('%s gera para outra pessoa', async (uid) => {
    mockDb = as(uid);
    const result = await createSharedList({
        title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
        assignedTo: 'linksA', assignedName: 'Lia', territories: [{ id: 'terrA', name: 'A' }],
    });

    expect(result).toMatchObject({ success: true });
    const closed = await read('shared_lists/terrA__h_v1');
    expect(closed).toMatchObject({ status: 'archived', assignedTo: 'pubA', assignedName: 'Ana' });
    expect(closed.assignedAt.isEqual(STARTED)).toBe(true);
    const current = await read('shared_lists/terrA');
    expect(current).toMatchObject({ status: 'active', assignedTo: 'linksA', assignedName: 'Lia', version: 2 });
    expect(current.assignedAt.isEqual(closed.returnedAt)).toBe(true);
    expect(await read('territories/terrA')).toMatchObject({ assignedTo: 'linksA', assignedToUsers: ['linksA'] });
});

it('sem o registro do ciclo anterior, o cartão não recomeça nem o responsável sai do território', async () => {
    await assertFails(updateDoc(doc(as('linksA'), 'shared_lists/terrA'), {
        assignedTo: 'linksA', assignedName: 'Lia', shareToken: 'novo',
        createdAt: serverTimestamp(), assignedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as('linksA'), 'territories/terrA'), {
        assignedToUsers: arrayRemove('pubA'), assignedTo: null, updatedAt: serverTimestamp(),
    }));
});
