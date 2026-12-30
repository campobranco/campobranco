/**
 * Correções lote 5: quem pode gerar link substitui o de um cartão ativo (token e validade),
 * sem trocar quem já é responsável.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-lote12"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote12',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'], status: 'active',
    assignedTo: 'pubA', assignedName: 'Ana', shareToken: 'antigo', version: 1,
    expiresAt: new Date(Date.now() + 86_400_000), ...extra,
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A' },
            'users/linksA': { role: 'PUBLICADOR', congregationId: 'congA', permissions: { links: { create: true } } },
            'users/linksB': { role: 'PUBLICADOR', congregationId: 'congB', permissions: { links: { create: true } } },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubA2': { role: 'PUBLICADOR', congregationId: 'congA' },
            'territories/terrA': { congregationId: 'congA', status: 'Emprestado', assignedToUsers: [], activeLinkIds: ['terrA'] },
            'shared_lists/terrA': card(),
            'shared_lists/open': card({ assignedTo: '', assignedName: '' }),
            'shared_list_snapshots/terrA_addrA': { sharedListId: 'terrA', congregationId: 'congA', itemId: 'addrA', data: {} },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const list = (uid: string, id = 'terrA') => doc(as(uid), `shared_lists/${id}`);
const replacement = (extra: object = {}) => ({
    shareToken: 'novo', version: 2, expiresAt: null, updatedAt: serverTimestamp(), ...extra,
});

describe('substituir o link de um cartão ativo', () => {
    it('quem tem a permissão de gerar link troca token e validade, com o retrato junto', async () => {
        const db = as('linksA');
        const batch = writeBatch(db);
        batch.update(doc(db, 'shared_lists/terrA'), replacement());
        batch.update(doc(db, 'shared_list_snapshots/terrA_addrA'), { ttlExpiresAt: null });
        await assertSucceeds(batch.commit());
    });

    it('designa quando o cartão não tem responsável', async () => {
        await assertSucceeds(updateDoc(list('linksA', 'open'), replacement({ assignedTo: 'pubA', assignedName: 'Ana' })));
    });

    it('não troca quem já é responsável', async () => {
        await assertFails(updateDoc(list('linksA'), replacement({ assignedTo: 'pubA2', assignedName: 'Bia' })));
    });

    it('não leva outros campos junto', async () => {
        await assertFails(updateDoc(list('linksA'), replacement({ items: ['terrB'] })));
    });

    it.each(['pubA', 'pubA2', 'linksB'])('%s não pode', async (uid) => {
        await assertFails(updateDoc(list(uid), replacement()));
    });
});
