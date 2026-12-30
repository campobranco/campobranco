/**
 * Correções lote 3, "não visitar": quem não cuida dos territórios só tira a marcação editando
 * ou excluindo a visita que a fez.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-lote11"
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
        projectId: 'demo-rules-lote11',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const marked = (doNotVisitVisitId?: string | null) => ({
    congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1',
    visitStatus: 'doNotVisit', lastVisitedBy: 'pubA',
    ...(doNotVisitVisitId === undefined ? {} : { doNotVisitVisitId }),
});
const visit = (status: string) => ({
    addressId: 'byVisit', congregationId: 'congA', sharedListId: 'card', userId: 'pubA', status,
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/sc': { role: 'SC', circuitId: 'C1', congregationId: null },
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA' },
            'users/servantA': { role: 'SERVO', congregationId: 'congA' },
            'users/mapsA': { role: 'PUBLICADOR', congregationId: 'congA', permissions: { maps: { edit: true } } },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubA2': { role: 'PUBLICADOR', congregationId: 'congA' },
            'shared_lists/card': {
                congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
                status: 'active', expiresAt: new Date(Date.now() + 86_400_000),
            },
            'visits/marking': visit('doNotVisit'),
            'visits/other': visit('contacted'),
            'addresses/byVisit': marked('marking'),
            'addresses/byForm': marked(null),
            'addresses/legacy': marked(),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const proof = () => ({ linkProof: { listId: 'card', at: serverTimestamp() } });
const reset = () => ({ visitStatus: null, doNotVisitVisitId: null, lastVisitedAt: null, lastVisitedBy: null, ...proof() });
const address = (uid: string, id: string) => doc(as(uid), `addresses/${id}`);

describe('outra visita não sobrepõe', () => {
    it.each(['byVisit', 'byForm'])('publicador no link não troca o resultado (%s)', async (id) => {
        await assertFails(updateDoc(address('pubA2', id), {
            visitStatus: 'contacted', lastVisitedBy: 'pubA2', ...proof(),
        }));
        await assertFails(updateDoc(address('pubA', id), reset()));
    });

    it('nem passa a marcação para outra visita', async () => {
        await assertFails(updateDoc(address('pubA2', 'byVisit'), {
            doNotVisitVisitId: 'other', lastVisitedBy: 'pubA2', ...proof(),
        }));
    });
});

describe('a visita que marcou remove', () => {
    it('editada, no mesmo lote', async () => {
        const db = as('pubA2');
        const batch = writeBatch(db);
        batch.update(doc(db, 'visits/marking'), { status: 'contacted' });
        batch.update(doc(db, 'addresses/byVisit'), {
            visitStatus: 'contacted', doNotVisitVisitId: null, ...proof(),
        });
        await assertSucceeds(batch.commit());
    });

    it('editada antes, como no registro pelo link', async () => {
        const db = as('pubA2');
        await assertSucceeds(updateDoc(doc(db, 'visits/marking'), { status: 'contacted' }));
        await assertSucceeds(updateDoc(doc(db, 'addresses/byVisit'), {
            visitStatus: 'contacted', doNotVisitVisitId: null, lastVisitedBy: 'pubA2', ...proof(),
        }));
    });

    it('excluída, no mesmo lote', async () => {
        const db = as('pubA2');
        const batch = writeBatch(db);
        batch.delete(doc(db, 'visits/marking'));
        batch.update(doc(db, 'addresses/byVisit'), reset());
        await assertSucceeds(batch.commit());
    });

    it('excluir outra visita no lote não serve', async () => {
        const db = as('pubA2');
        const batch = writeBatch(db);
        batch.delete(doc(db, 'visits/other'));
        batch.update(doc(db, 'addresses/byVisit'), reset());
        await assertFails(batch.commit());
    });

    it('marcação anterior ao campo não tem como ser conferida', async () => {
        await assertSucceeds(updateDoc(address('pubA2', 'legacy'), reset()));
    });
});

describe('quem cuida dos territórios desativa', () => {
    it.each(['admin', 'sc', 'elderA', 'servantA', 'mapsA'])('%s', async (uid) => {
        await assertSucceeds(updateDoc(address(uid, 'byForm'), {
            visitStatus: null, doNotVisitVisitId: null, lastVisitedAt: null, lastVisitedBy: null,
        }));
    });
});
