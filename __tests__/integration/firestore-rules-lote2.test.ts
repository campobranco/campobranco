/**
 * Matriz de permissões, lote 2: entrada pelo link e histórico próprio.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules"
 */
import { readFileSync } from 'fs';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection, deleteDoc, deleteField, doc, getDocs, orderBy, query, serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote2',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const FUTURE = new Date(Date.now() + 86_400_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
    status: 'active', assignedTo: 'outro', expiresAt: FUTURE, ...extra,
});
const visit = (userId: string, congregationId: string) =>
    ({ congregationId, sharedListId: 'x', addressId: 'addrA', userId, status: 'contacted', visitDate: '2026-12-01' });
const OLD_PERMISSIONS = { maps: { edit: true }, members: { manage: true } };

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'users/former': { role: 'PUBLICADOR', congregationId: null, permissions: OLD_PERMISSIONS },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB' },
            'shared_lists/card': card(),
            'shared_lists/returned': card({ status: 'completed' }),
            'shared_lists/expired': card({ expiresAt: new Date(Date.now() - 1000) }),
            'shared_lists/archived': card({ status: 'archived' }),
            'shared_lists/manual': card({ title: 'Registro Manual' }),
            'visits/helpingA': visit('pubB', 'congA'),
            'visits/ownB': visit('pubB', 'congB'),
            'visits/looseA': visit('loose', 'congA'),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@teste.com` }).firestore();
const join = (uid: string, sharedListId: string, extra: object = { permissions: deleteField() }, congregationId = 'congA') =>
    updateDoc(doc(as(uid), `users/${uid}`), {
        congregationId, circuitCode: congregationId === 'congA' ? 'C1' : 'C2',
        joinProof: { sharedListId, at: serverTimestamp() }, ...extra,
    });

describe('entrada pelo link', () => {
    it.each(['card', 'returned'])('link válido vincula, mesmo com outro responsável (%s)', async (listId) => {
        await assertSucceeds(join('loose', listId));
    });

    it.each(['expired', 'archived', 'manual', 'inexistente'])('sem link válido não entra (%s)', async (listId) => {
        await assertFails(join('loose', listId));
    });

    it('o link não serve para entrar em outra congregação nem para trocar de congregação', async () => {
        await assertFails(join('loose', 'card', {}, 'congB'));
        await assertFails(join('pubB', 'card'));
    });

    it('entra só como publicador comum', async () => {
        await assertFails(join('loose', 'card', { role: 'SERVO' }));
        await assertFails(join('loose', 'card', { permissions: OLD_PERMISSIONS }));
        await assertFails(join('former', 'card', {}));
        await assertSucceeds(join('former', 'card'));
    });

    it('fora da entrada, o próprio usuário não mexe nas permissões', async () => {
        await assertFails(updateDoc(doc(as('former'), 'users/former'), { permissions: deleteField() }));
    });
});

describe('histórico próprio', () => {
    const mine = (uid: string) => getDocs(query(collection(as(uid), 'visits'), where('userId', '==', uid), orderBy('visitDate', 'desc')));

    it('traz as visitas de todas as congregações, e as de quem está sem vínculo', async () => {
        expect((await assertSucceeds(mine('pubB'))).docs.map(d => d.id).sort()).toEqual(['helpingA', 'ownB']);
        expect((await assertSucceeds(mine('loose'))).docs.map(d => d.id)).toEqual(['looseA']);
    });

    it('o autor edita e exclui a própria visita feita em outra congregação', async () => {
        await assertSucceeds(updateDoc(doc(as('pubB'), 'visits/helpingA'), { status: 'moved' }));
        await assertSucceeds(deleteDoc(doc(as('pubB'), 'visits/helpingA')));
    });

    it('publicador não edita nem exclui visita alheia', async () => {
        for (const uid of ['pubA', 'loose']) {
            await assertFails(updateDoc(doc(as(uid), 'visits/helpingA'), { status: 'moved' }));
            await assertFails(deleteDoc(doc(as(uid), 'visits/helpingA')));
        }
    });
});
