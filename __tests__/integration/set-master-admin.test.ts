/**
 * Bootstrap do ADMIN de uma instalação (scripts/set-master-admin.mjs) contra os emuladores.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore,auth --project demo-rules "npx jest __tests__/integration/set-master-admin"
 */
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

import { spawnSync } from 'child_process';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

jest.setTimeout(30000);

const PROJECT = 'demo-master';
const app = initializeApp({ projectId: PROJECT }, 'set-master-admin');
const db = getFirestore(app, 'default');

const run = (...args: string[]) =>
    spawnSync('node', ['scripts/set-master-admin.mjs', `--project=${PROJECT}`, ...args], {
        encoding: 'utf8',
        // Explícito: o process.env do sandbox do Jest não é herdado pelo processo filho.
        env: {
            ...process.env,
            FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
            FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        },
    });
const profile = async (uid: string) => (await db.collection('users').doc(uid).get()).data();
const account = (uid: string, emailVerified = true) =>
    getAuth(app).createUser({ uid, email: `${uid}@example.com`, emailVerified });

afterAll(async () => {
    await deleteApp(app);
});

beforeEach(async () => {
    const { users } = await getAuth(app).listUsers();
    await getAuth(app).deleteUsers(users.map(u => u.uid));
    await db.recursiveDelete(db.collection('users'));
});

it('recusa e-mail sem conta ou não verificado, sem gravar', async () => {
    await account('intruso', false);
    expect(run('--email=ninguem@example.com', '--apply').status).toBe(1);
    expect(run('--email=intruso@example.com', '--apply').status).toBe(1);
    expect((await db.collection('users').get()).size).toBe(0);
});

it('simula por padrão e só grava com --apply, preservando o perfil', async () => {
    await account('dono');
    await db.doc('users/dono').set({ role: 'PUBLICADOR', name: 'Dono', congregationId: 'c1' });

    expect(run('--email=dono@example.com').status).toBe(0);
    expect(await profile('dono')).toMatchObject({ role: 'PUBLICADOR' });

    expect(run('--email=dono@example.com', '--apply').status).toBe(0);
    expect(await profile('dono')).toMatchObject({ role: 'ADMIN', name: 'Dono', congregationId: 'c1' });
});

it('cria o perfil quando a conta ainda não tem um', async () => {
    await account('dono');
    expect(run('--email=dono@example.com', '--apply').status).toBe(0);
    expect(await profile('dono')).toMatchObject({ role: 'ADMIN', email: 'dono@example.com', congregationId: null });
});

it('o único ADMIN excluiu a própria conta: a instalação volta pelo mesmo script', async () => {
    await account('unico');
    expect(run('--email=unico@example.com', '--apply').status).toBe(0);

    // O que a exclusão pelo app deixa: sem perfil e sem login
    await db.doc('users/unico').delete();
    await getAuth(app).deleteUser('unico');
    expect((await db.collection('users').where('role', '==', 'ADMIN').get()).size).toBe(0);

    await account('sucessor');
    expect(run('--email=sucessor@example.com', '--apply').status).toBe(0);
    expect(await profile('sucessor')).toMatchObject({ role: 'ADMIN' });
});

it('mantém um único ADMIN: trocar exige --replace', async () => {
    await account('antigo');
    await account('novo');
    run('--email=antigo@example.com', '--apply');

    expect(run('--email=novo@example.com', '--apply').status).toBe(1);
    expect(await profile('novo')).toBeUndefined();

    expect(run('--email=novo@example.com', '--replace', '--apply').status).toBe(0);
    expect(await profile('novo')).toMatchObject({ role: 'ADMIN' });
    expect(await profile('antigo')).toMatchObject({ role: 'PUBLICADOR' });
});
