/**
 * ADMIN único: o e-mail master configurado no deploy. `role` gravado não concede ADMIN.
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
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, arrayUnion, writeBatch } from 'firebase/firestore';
import { buildRules, MASTER_EMAIL } from './helpers/rules';

jest.setTimeout(30000);

const OTHER_MASTER = 'outro-master@example.com';
let env: RulesTestEnvironment;
let swapped: RulesTestEnvironment;

const start = (projectId: string, email: string) => initializeTestEnvironment({
    projectId,
    firestore: { rules: buildRules(email), host: '127.0.0.1', port: 8080 },
});

async function seed(target: RulesTestEnvironment) {
    await target.clearFirestore();
    await target.withSecurityRulesDisabled(async (ctx) => {
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'circuits/C1': { code: 'C1' },
            'cities/cityA': { congregationId: 'congA' },
            'cities/cityB': { congregationId: 'congB' },
            'system_logs/l1': { message: 'x' },
            // Perfis com ADMIN gravado que não são o master
            'users/stale': { role: 'ADMIN', congregationId: null },
            'users/staleA': { role: 'ADMIN', congregationId: 'congA' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB' },
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA' },
        };
        for (const [path, data] of Object.entries(docs)) await setDoc(doc(ctx.firestore(), path), data);
    });
}

beforeAll(async () => {
    env = await start('demo-rules-master', MASTER_EMAIL);
    swapped = await start('demo-rules-master-swap', OTHER_MASTER);
});

afterAll(async () => {
    await env?.cleanup();
    await swapped?.cleanup();
});

beforeEach(async () => {
    await seed(env);
    await seed(swapped);
});

const login = (target: RulesTestEnvironment, uid: string, email: string, verified = true) =>
    target.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const master = () => login(env, 'dono', MASTER_EMAIL);
const common = (uid: string) => login(env, uid, `${uid}@example.com`);

type Db = ReturnType<typeof login>;

// Operações exclusivas do ADMIN global
const adminOperations = (db: Db): (() => Promise<unknown>)[] => [
    () => getDoc(doc(db, 'users/pubB')),
    () => getDocs(collection(db, 'users')),
    () => setDoc(doc(db, 'circuits/C9'), { code: 'C9' }),
    () => writeBatch(db)
        .set(doc(db, 'congregations/congC'), { name: 'C', circuitCode: 'C1' })
        .update(doc(db, 'circuits/C1'), { congregationIds: arrayUnion('congC') })
        .commit(),
    () => getDoc(doc(db, 'system_logs/l1')),
    () => updateDoc(doc(db, 'cities/cityB'), { name: 'B' }),
    () => updateDoc(doc(db, 'users/pubB'), { role: 'ANCIAO' }),
];

async function expectAdmin(db: Db) {
    for (const operation of adminOperations(db)) await assertSucceeds(operation());
}

async function expectNoAdmin(db: Db) {
    for (const operation of adminOperations(db)) await assertFails(operation());
}

describe('(a) o e-mail master é ADMIN', () => {
    it('mesmo sem documento de perfil', async () => {
        await expectAdmin(master());
    });

    it.each([
        ['sem role', { congregationId: null }],
        ['como publicador', { role: 'PUBLICADOR', congregationId: null }],
    ])('mesmo com perfil %s', async (_label, profile) => {
        await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'users/dono'), profile));
        await expectAdmin(master());
    });

    it('sem diferenciar maiúsculas no token', async () => {
        await assertSucceeds(getDoc(doc(login(env, 'dono', 'Master@Example.com'), 'system_logs/l1')));
    });

    it('cria o próprio perfil no primeiro acesso', async () => {
        await assertSucceeds(setDoc(doc(master(), 'users/dono'), { role: 'PUBLICADOR', congregationId: null }));
    });

    it('não vale com o e-mail não verificado', async () => {
        await expectNoAdmin(login(env, 'dono', MASTER_EMAIL, false));
    });
});

describe('(b) outra conta não é ADMIN, mesmo com role ADMIN gravado', () => {
    it.each(['stale', 'staleA'])('%s', async (uid) => {
        await expectNoAdmin(common(uid));
    });

    it('o documento também não dá leitura nem cuidado de territórios', async () => {
        await assertFails(getDoc(doc(common('stale'), 'cities/cityA')));
        await assertFails(updateDoc(doc(common('staleA'), 'cities/cityA'), { name: 'A' }));
    });

    it('snapshot de link vencido: só o master lê sem vínculo', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            const db = ctx.firestore();
            await setDoc(doc(db, 'shared_lists/expired'), { congregationId: 'congA', expiresAt: new Date(Date.now() - 3_600_000) });
            await setDoc(doc(db, 'shared_list_snapshots/expired_a1'), { congregationId: 'congA', sharedListId: 'expired' });
        });
        await assertSucceeds(getDoc(doc(master(), 'shared_list_snapshots/expired_a1')));
        await assertFails(getDoc(doc(common('stale'), 'shared_list_snapshots/expired_a1')));
    });

    it('quem tem vínculo segue como publicador', async () => {
        await assertSucceeds(getDoc(doc(common('staleA'), 'cities/cityA')));
    });
});

describe('(c) trocar a configuração troca o master', () => {
    it('o novo e-mail ganha o poder e o anterior perde', async () => {
        await expectAdmin(login(swapped, 'novo', OTHER_MASTER));
        await expectNoAdmin(login(swapped, 'dono', MASTER_EMAIL));
        await expectNoAdmin(login(env, 'novo', OTHER_MASTER));
    });
});

describe('(d) ninguém cria, designa ou remove ADMIN pelo app', () => {
    const actors: [string, () => Db][] = [
        ['master', master],
        ['ancião', () => common('elderA')],
        ['publicador', () => common('pubA')],
        ['perfil com ADMIN antigo', () => common('staleA')],
    ];

    it.each(actors)('%s não cria nem designa', async (_label, db) => {
        await assertFails(setDoc(doc(db(), 'users/novo'), { role: 'ADMIN', congregationId: 'congA' }));
        await assertFails(setDoc(doc(db(), 'users/novo'), { role: 'PUBLICADOR', roles: ['ADMIN'], congregationId: 'congA' }));
        await assertFails(updateDoc(doc(db(), 'users/pubA'), { role: 'ADMIN' }));
        await assertFails(updateDoc(doc(db(), 'users/pubA'), { roles: ['ADMIN'] }));
    });

    it.each(actors)('%s não remove o ADMIN gravado', async (_label, db) => {
        await assertFails(updateDoc(doc(db(), 'users/staleA'), { role: 'PUBLICADOR' }));
        await assertFails(updateDoc(doc(db(), 'users/staleA'), { role: deleteField() }));
    });

    it.each(actors.slice(1))('%s não grava o e-mail master em um perfil', async (_label, db) => {
        await assertFails(updateDoc(doc(db(), 'users/pubA'), { email: MASTER_EMAIL }));
        await assertFails(setDoc(doc(db(), 'users/novo'), { email: 'Master@Example.com', role: 'PUBLICADOR', congregationId: 'congA' }));
    });

    it('o poder do master não depende do documento: apagá-lo não muda nada', async () => {
        await env.withSecurityRulesDisabled(ctx =>
            setDoc(doc(ctx.firestore(), 'users/dono'), { role: 'PUBLICADOR', congregationId: 'congA' }));
        await assertSucceeds(deleteDoc(doc(common('elderA'), 'users/dono')));
        await expectAdmin(master());
    });
});

describe('(e) escopo do lote 3 com o master do env', () => {
    const profile = (uid: string, data: object) =>
        env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), `users/${uid}`), data));

    it('o master entra e sai de congregação pelo painel, sem gravar circuitCode', async () => {
        await profile('dono', { role: 'PUBLICADOR', congregationId: null });
        await assertSucceeds(updateDoc(doc(master(), 'users/dono'), { congregationId: 'congA' }));
        await assertSucceeds(updateDoc(doc(master(), 'users/dono'), { congregationId: null }));
    });

    it('nos outros perfis nem o master grava circuito divergente, mesmo com ADMIN gravado', async () => {
        await assertFails(updateDoc(doc(master(), 'users/pubA'), { congregationId: 'congB' }));
        await assertFails(updateDoc(doc(master(), 'users/stale'), { congregationId: 'congA' }));
        await assertSucceeds(updateDoc(doc(master(), 'users/stale'), { congregationId: 'congA', circuitCode: 'C1' }));
    });

    it('perfil com ADMIN gravado entra por convite como publicador comum', async () => {
        await env.withSecurityRulesDisabled(ctx =>
            setDoc(doc(ctx.firestore(), 'invites/tokA'), { congregationId: 'congA' }));
        const join = { congregationId: 'congA', circuitCode: 'C1', joinProof: { inviteToken: 'tokA', at: serverTimestamp() } };
        await assertFails(updateDoc(doc(common('stale'), 'users/stale'), { ...join, permissions: { members: { manage: true } } }));
        await assertSucceeds(updateDoc(doc(common('stale'), 'users/stale'), join));
        await expectNoAdmin(common('stale'));
    });
});
