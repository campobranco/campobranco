/**
 * Matriz de permissões, lote 13: cartão ou território devolvido sem retomar não recebe visita
 * nova, edição nem exclusão de ninguém, também por escrita direta. Ciclo anterior, link vencido e
 * devolvido sem validade seguem como antes.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

const mockSession: { db: any; currentUser: any } = { db: null, currentUser: null };

jest.mock('../../lib/firebase', () => ({
    get db() { return mockSession.db; },
    auth: { get currentUser() { return mockSession.currentUser; } },
}));
jest.mock('../../lib/services/audit_logs', () => ({ logActivity: jest.fn(async () => {}) }));

import { markAllAddressesAsWorked } from '../../lib/services/visits';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote13',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const hours = (n: number) => Timestamp.fromMillis(Date.now() + n * 3_600_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA', 'terrB'],
    status: 'active', assignedTo: 'pubA', assignedName: 'Ana', assignedAt: hours(-10), expiresAt: hours(7 * 24),
    ...extra,
});
const visit = (userId: string, sharedListId: string, extra: object = {}) => ({
    congregationId: 'congA', territoryId: 'terrA', addressId: 'addrA', sharedListId, userId,
    publisherName: 'Ana', status: 'contacted', createdAt: hours(-1), ...extra,
});
const territorySnapshot = (sharedListId: string, visitStatus?: string) => ({
    congregationId: 'congA', sharedListId, itemId: 'terrA', data: { name: 'A', ...(visitStatus ? { visitStatus } : {}) },
});

// Cartões com visita registrada, por situação
const CARDS: Record<string, object> = {
    active: card(),
    returned: card({ status: 'completed', expiresAt: hours(12) }),
    closed: card({ status: 'completed', expiresAt: hours(-1) }),
    returnedNever: card({ status: 'completed', expiresAt: null }),
    alone: card(),
    aloneNever: card({ expiresAt: null }),
    aloneExpired: card({ expiresAt: hours(-1) }),
};
const ALONE = ['alone', 'aloneNever', 'aloneExpired'];

const USERS: Record<string, object> = {
    pubA: { role: 'PUBLICADOR', congregationId: 'congA' },
    pubW: { role: 'PUBLICADOR', congregationId: 'congA' },
    servantA: { role: 'SERVO', congregationId: 'congA' },
    elderA: { role: 'ANCIAO', congregationId: 'congA' },
    mapsA: { role: 'PUBLICADOR', congregationId: 'congA', permissions: { maps: { edit: true, delete: true } } },
    mapsDelA: { role: 'PUBLICADOR', congregationId: 'congA', permissions: { maps: { delete: true } } },
    sc: { role: 'SC', circuitId: 'C1', congregationId: null },
    admin: { congregationId: null },
};

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
        };
        for (const [uid, data] of Object.entries(USERS)) docs[`users/${uid}`] = data;
        for (const [id, data] of Object.entries(CARDS)) {
            docs[`shared_lists/${id}`] = data;
            docs[`shared_list_snapshots/${id}_terrA`] = territorySnapshot(id, ALONE.includes(id) ? 'completed' : undefined);
            docs[`visits/${id}`] = visit('pubA', id);
            docs[`visits/${id}_old`] = visit('pubA', id, { createdAt: hours(-100) });
        }
        for (const [path, data] of Object.entries(docs)) await setDoc(doc(db, path), data);
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const create = (uid: string, listId: string, extra: object = {}) =>
    setDoc(doc(as(uid), `visits/new_${uid}`), visit(uid, listId, { createdAt: serverTimestamp(), ...extra }));
const edit = (uid: string, id: string) => updateDoc(doc(as(uid), `visits/${id}`), { status: 'moved' });
const remove = (uid: string, id: string) => deleteDoc(doc(as(uid), `visits/${id}`));

const EVERYONE = ['pubA', 'pubW', 'servantA', 'elderA', 'mapsA', 'mapsDelA', 'sc', 'admin'];

describe.each([
    ['cartão devolvido', 'returned'],
    ['território devolvido sozinho', 'alone'],
    ['território devolvido sozinho, link sem validade', 'aloneNever'],
])('%s: visita do ciclo atual', (_nome, listId) => {
    it.each(EVERYONE)('%s não cria', async (uid) => {
        await assertFails(create(uid, listId));
    });

    it.each(EVERYONE)('%s não edita', async (uid) => {
        await assertFails(edit(uid, listId));
    });

    it.each(EVERYONE)('%s não exclui', async (uid) => {
        await assertFails(remove(uid, listId));
    });
});

describe('território devolvido sozinho não trava o resto do cartão', () => {
    it('cria visita de outro território', async () => {
        await assertSucceeds(create('pubW', 'alone', { territoryId: 'terrB', addressId: 'addrB' }));
    });

    it('edição não move visita para o território devolvido', async () => {
        await env.withSecurityRulesDisabled((ctx) =>
            setDoc(doc(ctx.firestore(), 'visits/onB'), visit('pubA', 'alone', { territoryId: 'terrB' })));
        await assertSucceeds(edit('pubA', 'onB'));
        await assertFails(updateDoc(doc(as('pubA'), 'visits/onB'), { territoryId: 'terrA' }));
    });

    it('"todas trabalhadas" do app passa num cartão com muitos territórios', async () => {
        const items = Array.from({ length: 45 }, (_, i) => `t${i}`);
        await env.withSecurityRulesDisabled(async (ctx) => {
            const db = ctx.firestore();
            await setDoc(doc(db, 'shared_lists/big'), card({ items }));
            await Promise.all(items.map((territoryId, i) =>
                setDoc(doc(db, `shared_list_snapshots/big_a${i}`), {
                    congregationId: 'congA', sharedListId: 'big', itemId: `a${i}`, type: 'address',
                    data: { territoryId, street: 'Rua 1' },
                })));
        });
        mockSession.db = as('pubA');
        mockSession.currentUser = { uid: 'pubA' };

        expect(await markAllAddressesAsWorked({ shareId: 'big', userId: 'pubA', userName: 'Ana' }))
            .toEqual({ success: true, count: 45 });
    });
});

describe('o que não muda', () => {
    it.each(['pubA', 'pubW', 'servantA', 'admin'])('cartão ativo: %s cria, edita e exclui', async (uid) => {
        await assertSucceeds(create(uid, 'active'));
        await assertSucceeds(edit(uid, 'active'));
        await assertSucceeds(remove(uid, 'active'));
    });

    it.each(['returned', 'alone', 'aloneNever'])('%s: visita de ciclo anterior se edita e exclui', async (listId) => {
        await assertSucceeds(edit('pubA', `${listId}_old`));
        await assertSucceeds(remove('pubA', `${listId}_old`));
    });

    it.each(['closed', 'returnedNever', 'aloneExpired'])('%s não é barrado', async (listId) => {
        await assertSucceeds(create('pubA', listId));
        await assertSucceeds(edit('pubA', listId));
        await assertSucceeds(remove('pubA', listId));
    });

    it('quem exclui o endereço ainda grava o texto na visita de cartão devolvido', async () => {
        await assertSucceeds(updateDoc(doc(as('mapsDelA'), 'visits/returned'), { addressText: 'Rua 1' }));
    });

    it('excluir a própria conta ainda grava o nome na visita sem nome', async () => {
        await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'visits/unnamed'),
            { congregationId: 'congA', userId: 'pubA', sharedListId: 'returned', status: 'contacted' }));
        const at = (uid: string) => doc(as(uid), 'visits/unnamed');
        await assertFails(updateDoc(at('servantA'), { publisherName: 'Ana', userName: 'Ana' }));
        await assertFails(updateDoc(at('pubA'), { publisherName: 'Ana', status: 'moved' }));
        await assertSucceeds(updateDoc(at('pubA'), { publisherName: 'Ana', userName: 'Ana' }));
        await assertFails(updateDoc(at('pubA'), { publisherName: 'Outra' }));
    });
});
