/**
 * Correções lote 10: quem já tem vínculo em outra congregação pode aceitar cartão aberto
 * ajudando como responsável, sem trocar de vínculo. Sem vínculo continua bloqueado direto no banco.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-lote10"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote10',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const FUTURE = Timestamp.fromMillis(Date.now() + 7 * 86_400_000);
const IN_24H = Timestamp.fromMillis(Date.now() + 24 * 3_600_000);
const PAST = Timestamp.fromMillis(Date.now() - 3_600_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA',
    title: 'Cartão',
    type: 'territory',
    items: ['terrA'],
    status: 'active',
    assignedTo: '',
    assignedName: '',
    expiresAt: FUTURE,
    ...extra,
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB', circuitCode: 'C2' },
            'users/servantB': { role: 'SERVO', congregationId: 'congB', circuitCode: 'C2' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'territories/terrA': {
                congregationId: 'congA',
                status: 'Emprestado',
                assignedToUsers: [],
                activeLinkIds: ['terrA'],
                activeLinkId: 'terrA',
            },
            'shared_lists/terrA': card(),
            'shared_lists/taken': card({ assignedTo: 'outro', assignedName: 'Outro' }),
            'shared_lists/expired': card({ expiresAt: PAST }),
            'shared_lists/completed': card({ status: 'completed' }),
            'shared_lists/archived': card({ status: 'archived' }),
            'shared_lists/manual': card({ title: 'Registro Manual' }),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const accept = (uid: string, listId = 'terrA') => {
    const db = as(uid);
    const batch = writeBatch(db);
    batch.update(doc(db, `shared_lists/${listId}`), {
        assignedTo: uid,
        assignedName: uid,
        status: 'active',
        updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'territories/terrA'), {
        status: 'Emprestado',
        assignedToUsers: [uid],
        assignedTo: null,
        activeLinkId: listId,
    });
    return batch.commit();
};

describe('lote 10 — aceitar cartão de outra congregação nas regras', () => {
    it.each(['pubB', 'servantB'])(
        '%s (congB) aceita cartão aberto de congA sem trocar de vínculo',
        async (uid) => {
            await assertSucceeds(accept(uid));
            expect((await getDoc(at(uid, `users/${uid}`))).data()?.congregationId).toBe('congB');
            await assertFails(updateDoc(at(uid, `users/${uid}`), {
                congregationId: 'congA',
                circuitCode: 'C1',
                joinProof: { sharedListId: 'terrA', at: serverTimestamp() },
            }));
        }
    );

    it('após aceitar, o ajudante de outra congregação consegue se remover do cartão ativo', async () => {
        await assertSucceeds(accept('pubB'));
        await assertSucceeds(updateDoc(at('pubB', 'shared_lists/terrA'), {
            assignedTo: null,
            assignedName: null,
            updatedAt: serverTimestamp(),
        }));
    });

    it('após aceitar, o ajudante de outra congregação consegue devolver o cartão', async () => {
        await assertSucceeds(accept('pubB'));
        await assertSucceeds(updateDoc(at('pubB', 'shared_lists/terrA'), {
            status: 'completed',
            returnedAt: serverTimestamp(),
            expiresAt: IN_24H,
            expiresAtBeforeReturn: FUTURE,
            updatedAt: serverTimestamp(),
        }));
    });

    it.each(['taken', 'expired', 'completed', 'archived', 'manual'])(
        'bloqueia pubB ao tentar aceitar cartão %s',
        async (listId) => {
            await assertFails(updateDoc(at('pubB', `shared_lists/${listId}`), {
                assignedTo: 'pubB',
                assignedName: 'Bia',
                status: 'active',
                updatedAt: serverTimestamp(),
            }));
        }
    );

    it('sem vínculo (loose) continua bloqueado de aceitar direto no banco', async () => {
        await assertFails(accept('loose'));
        await assertFails(updateDoc(at('loose', 'shared_lists/terrA'), {
            assignedTo: 'loose',
            assignedName: 'Loose',
            status: 'active',
            updatedAt: serverTimestamp(),
        }));
    });
});
