/**
 * Correções lote 8: servo (e quem tem members.invite ou members.manage) gera o próprio
 * convite na própria congregação, sem depender de token criado por ancião/ADMIN.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-lote8"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote8',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/scInA': { role: 'SC', congregationId: null, circuitId: 'C1' },
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA', circuitCode: 'C1' },
            'users/servantA': { role: 'SERVO', congregationId: 'congA', circuitCode: 'C1' },
            'users/servantB': { role: 'SERVO', congregationId: 'congB', circuitCode: 'C2' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA', circuitCode: 'C1' },
            'users/invitePermA': { role: 'PUBLICADOR', congregationId: 'congA', circuitCode: 'C1', permissions: { members: { invite: true } } },
            'users/inviteFlatA': { role: 'PUBLICADOR', congregationId: 'congA', circuitCode: 'C1', permissions: { membersInvite: true } },
            'users/managerA': { role: 'PUBLICADOR', congregationId: 'congA', circuitCode: 'C1', permissions: { members: { manage: true } } },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'invites/existingA': { congregationId: 'congA' },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);

describe('lote 8 — servo e permissões de convite geram o próprio token', () => {
    it('servo cria convite para a própria congregação e um novo publicador entra com ele', async () => {
        await assertSucceeds(setDoc(at('servantA', 'invites/tokServo'), {
            congregationId: 'congA',
            createdAt: serverTimestamp(),
        }));

        await assertSucceeds(setDoc(at('loose', 'users/loose'), {
            congregationId: 'congA',
            circuitCode: 'C1',
            role: 'PUBLICADOR',
            joinProof: { inviteToken: 'tokServo', at: serverTimestamp() },
        }, { merge: true }));
    });

    it.each(['invitePermA', 'inviteFlatA', 'managerA', 'elderA', 'admin'])(
        '%s cria convite para congA',
        async (uid) => {
            await assertSucceeds(setDoc(at(uid, `invites/tok-${uid}`), {
                congregationId: 'congA',
                createdAt: serverTimestamp(),
            }));
        }
    );

    it('isola por congregação e bloqueia publicador comum e sem vínculo', async () => {
        await assertFails(setDoc(at('servantA', 'invites/x1'), { congregationId: 'congB' }));
        await assertFails(setDoc(at('servantB', 'invites/x2'), { congregationId: 'congA' }));
        await assertFails(setDoc(at('pubA', 'invites/x3'), { congregationId: 'congA' }));
        await assertFails(setDoc(at('loose', 'invites/x4'), { congregationId: 'congA' }));

        const listA = (uid: string) => getDocs(query(collection(as(uid), 'invites'), where('congregationId', '==', 'congA')));
        await assertFails(listA('pubA'));
        await assertFails(listA('loose'));
        await assertSucceeds(listA('servantA'));
        await assertSucceeds(listA('inviteFlatA'));
    });

    it('revogar/apagar convite continua restrito a quem gerencia membros', async () => {
        await assertFails(deleteDoc(at('servantA', 'invites/existingA')));
        await assertFails(deleteDoc(at('invitePermA', 'invites/existingA')));
        await assertFails(deleteDoc(at('pubA', 'invites/existingA')));

        for (const uid of ['elderA', 'managerA', 'scInA', 'admin']) {
            await env.withSecurityRulesDisabled(async (ctx) => {
                await setDoc(doc(ctx.firestore(), 'invites/existingA'), { congregationId: 'congA' });
            });
            await assertSucceeds(deleteDoc(at(uid, 'invites/existingA')));
        }
    });
});
