/**
 * Correções lote 7: cartão fechado (completed, archived ou expired) não pode perder
 * o nome gravado que o S-13 mostra, mesmo para servo, ancião, SC ou master.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-lote7"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote7',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const FUTURE = new Date(Date.now() + 86_400_000);
const LATER = new Date(Date.now() + 7 * 86_400_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA',
    title: 'Cartão',
    type: 'territory',
    items: ['terrA'],
    status: 'active',
    assignedTo: 'pubA',
    assignedName: 'Ana Silva',
    expiresAt: FUTURE,
    ...extra,
});
const member = (role: string, congregationId: string, permissions?: object) =>
    ({ role, congregationId, ...(permissions ? { permissions } : {}) });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/scInA': { role: 'SC', congregationId: 'congA', circuitId: 'C1' },
            'users/elderA': member('ANCIAO', 'congA'),
            'users/servantA': member('SERVO', 'congA'),
            'users/pubA': member('PUBLICADOR', 'congA'),
            'users/linksA': member('PUBLICADOR', 'congA', { links: { create: true } }),
            'users/s13A': member('PUBLICADOR', 'congA', { s13: { edit: true } }),
            'shared_lists/active': card(),
            'shared_lists/completed': card({ status: 'completed', expiresAt: FUTURE, expiresAtBeforeReturn: LATER }),
            'shared_lists/archived': card({ status: 'archived' }),
            'shared_lists/expired': card({ status: 'expired', releasedFrom: 'active' }),
            'shared_lists/emptyName': card({ status: 'completed', assignedName: '' }),
            'shared_lists/manualClosed': card({ title: 'Registro Manual', status: 'completed' }),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const at = (uid: string, id: string) => doc(as(uid), `shared_lists/${id}`);
const release = () => ({ assignedTo: null, assignedName: null, updatedAt: serverTimestamp() });

describe('lote 7 — keepsClosedAssignee em shared_lists', () => {
    it.each(['completed', 'archived', 'expired'])(
        'bloqueia remover responsável ou zerar nome em cartão %s',
        async (id) => {
            for (const uid of ['pubA', 'servantA', 'elderA', 'scInA', 'admin']) {
                await assertFails(updateDoc(at(uid, id), release()));
                await assertFails(updateDoc(at(uid, id), { assignedName: '' }));
                await assertFails(updateDoc(at(uid, id), { assignedTo: null }));
            }
        }
    );

    it('Registro Manual fechado não aceita ficar sem nome, mas aceita editar mantendo nome válido', async () => {
        for (const uid of ['servantA', 'elderA', 's13A']) {
            await assertFails(updateDoc(at(uid, 'manualClosed'), { assignedName: null }));
            await assertFails(updateDoc(at(uid, 'manualClosed'), { assignedName: '' }));
            await assertSucceeds(updateDoc(at(uid, 'manualClosed'), { assignedName: 'Carlos' }));
        }
    });

    it.each(['pubA', 'servantA', 'elderA', 'scInA', 'admin'])(
        '%s continua podendo remover responsável em cartão ativo',
        async (uid) => {
            await assertSucceeds(updateDoc(at(uid, 'active'), release()));
        }
    );

    it('arquivar (purga de snapshots) sem alterar assignedTo/assignedName continua permitido', async () => {
        await assertSucceeds(updateDoc(at('servantA', 'completed'), {
            status: 'archived',
            snapshotsPurgedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        }));
    });

    it('retomar cartão devolvido nas 24h (takesCardBack) continua permitido', async () => {
        await assertSucceeds(updateDoc(at('pubA', 'completed'), {
            status: 'active',
            returnedAt: null,
            expiresAt: LATER,
            updatedAt: serverTimestamp(),
        }));
    });

    it('preencher nome vazio (exclusão de conta) funciona uma única vez', async () => {
        await assertSucceeds(updateDoc(at('pubA', 'emptyName'), { assignedName: 'Ana Silva' }));
        await assertFails(updateDoc(at('pubA', 'emptyName'), { assignedName: 'Outro Nome' }));
    });

    it.each(['servantA', 'linksA'])('%s abre novo ciclo no mesmo documento fechado', async (uid) => {
        await assertSucceeds(updateDoc(at(uid, 'completed'), {
            status: 'active',
            createdAt: serverTimestamp(),
            assignedTo: '',
            assignedName: '',
            shareToken: 'novo',
            version: 2,
            updatedAt: serverTimestamp(),
        }));
    });
});
