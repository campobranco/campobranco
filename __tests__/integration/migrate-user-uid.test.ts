/**
 * Migração de UID (scripts/migrate-user-uid.mjs) contra os emuladores.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore,auth --project demo-rules "npx jest __tests__/integration/migrate-user-uid"
 */
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

import { spawn } from 'child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

jest.setTimeout(60000);

// Projeto próprio: não toca nos dados de outras suítes que usem o mesmo emulador
const PROJECT = 'demo-migrate-uid';
const OLD = 'uid-antigo-teste';
const NEW = 'uid-novo-teste';
const EMAIL = 'conta@example.com';
const app = initializeApp({ projectId: PROJECT }, 'migrate-user-uid');
const db = getFirestore(app, 'default');
const auth = getAuth(app);

let backupDir: string;

// Assíncrono: o servidor falso de Storage roda neste mesmo processo
const run = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ status: number | null; out: string }>(done => {
        const child = spawn('node', ['scripts/migrate-user-uid.mjs', `--project=${PROJECT}`, ...args], {
            env: {
                ...process.env,
                FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
                FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
                ...env,
            },
        });
        let out = '';
        child.stdout.on('data', d => (out += d));
        child.stderr.on('data', d => (out += d));
        child.on('close', status => done({ status, out }));
    });
const UIDS = [`--old-uid=${OLD}`, `--new-uid=${NEW}`];
const migrate = (...extra: string[]) => run([...UIDS, ...extra]);
const apply = (...extra: string[]) => migrate('--apply', `--backup-dir=${backupDir}`, ...extra);

const DATE_OLD = Timestamp.fromDate(new Date('2024-01-10T12:00:00Z'));
const DATE_NEW = Timestamp.fromDate(new Date('2026-12-01T12:00:00Z'));

const card = (extra: object) => ({
    congregationId: 'congA', type: 'territory', assignedTo: OLD, createdBy: OLD, updatedAt: DATE_OLD, ...extra,
});

const SEED: Record<string, object> = {
    [`users/${OLD}`]: {
        name: 'Nome Antigo', email: EMAIL, role: 'ADMIN', roles: ['ADMIN'], congregationId: 'congA',
        circuitId: 'C1', circuitCode: 'C1', permissions: { maps: { edit: true } }, preferences: { theme: 'dark' },
        notificationsEnabled: false, photoURL: 'https://example.com/foto.png', createdAt: DATE_OLD,
        termsAcceptedAt: DATE_OLD, joinProof: 'prova',
    },
    [`users/${NEW}`]: {
        name: 'Nome Novo', email: EMAIL, role: 'PUBLICADOR', roles: ['PUBLICADOR'], congregationId: null,
        createdAt: DATE_NEW,
    },
    'users/outro': { name: 'Outro', role: 'PUBLICADOR', congregationId: 'congA' },
    'circuits/C1': { code: 'C1', overseerId: 'outro' },
    'shared_lists/terrA': card({ status: 'active', items: ['terrA'], assignedName: 'Gravado' }),
    'shared_lists/terrB__h_v1': card({ status: 'archived', items: ['terrB'], assignedName: 'Gravado' }),
    'shared_lists/terrC': card({ status: 'completed', items: ['terrC'], assignedName: '' }),
    'territories/terrA': { assignedTo: OLD, assignedToUsers: [OLD, NEW, 'outro'], updatedAt: DATE_OLD },
    'territories/terrB': { assignedTo: OLD, assignedToUsers: [OLD, 'outro'], updatedAt: DATE_OLD },
    'visits/v1': { userId: OLD, userName: 'Gravado', createdAt: DATE_OLD },
    'addresses/a1': { lastVisitedBy: OLD, street: 'Rua 1' },
    'addresses/a1/history/h1': { userId: OLD },
    'witnessing_points/w1': { activeUsers: [{ uid: OLD, name: 'Gravado' }, { uid: 'outro', name: 'Outro' }] },
    'witnessing_points/w2': { activeUsers: [{ id: OLD, name: 'Gravado' }] },
    'bug_reports/b1': { userId: OLD, description: 'x' },
    'closed_service_years/congA_2025': { closedBy: OLD, s13Snapshot: { rows: [{ assignments: [{ id: OLD }] }] } },
    'system_logs/l1': { userId: OLD, message: `ação em users/${OLD}` },
    'security_logs/s1': { uid: OLD, resource: `users/${OLD}` },
    'lgpd_logs/g1': { userId: OLD },
    'shared_list_snapshots/terrA_a1': { sharedListId: 'terrA', data: { lastVisitedBy: OLD } },
    'shared_list_snapshots/terrA_a1/visits/sv1': { userId: OLD },
    'settings/x': { nota: `responsável: ${OLD}`, porUsuario: { [OLD]: 'fulana@example.com' } },
    'fantasma/pai/filhos/f1': { dono: OLD },
};
const HISTORY = Object.keys(SEED).filter(p =>
    /^(closed_service_years|system_logs|security_logs|lgpd_logs|shared_list_snapshots)\//.test(p) || p.includes('/history/'));

async function dump() {
    const out: Record<string, FirebaseFirestore.DocumentData> = {};
    const walk = async (collections: FirebaseFirestore.CollectionReference[]) => {
        for (const col of collections) {
            for (const ref of await col.listDocuments()) {
                const snap = await ref.get();
                if (snap.exists) out[ref.path] = snap.data()!;
                await walk(await ref.listCollections());
            }
        }
    };
    await walk(await db.listCollections());
    return out;
}
const data = async (path: string) => (await db.doc(path).get()).data();
const backups = () => (existsSync(backupDir) ? readdirSync(backupDir).map(f => join(backupDir, f)) : []);

beforeEach(async () => {
    backupDir = join(mkdtempSync(join(tmpdir(), 'cb-migrate-')), 'bkp');
    await auth.deleteUsers([OLD, NEW]);
    await auth.createUser({ uid: NEW, email: EMAIL, emailVerified: true });
    for (const col of await db.listCollections()) await db.recursiveDelete(col);
    await db.recursiveDelete(db.collection('fantasma'));
    for (const [path, value] of Object.entries(SEED)) await db.doc(path).set(value);
});

afterEach(() => rmSync(join(backupDir, '..'), { recursive: true, force: true }));
afterAll(async () => {
    await deleteApp(app);
});

it('simula por padrão: não grava nada e o relatório conta certo, sem e-mail nem nome', async () => {
    const before = await dump();
    const { status, out } = await migrate();

    expect(out).toContain('SIMULAÇÃO');
    expect(status).toBe(0);
    expect(await dump()).toEqual(before);
    expect(backups()).toEqual([]);
    // perfil, 3 cartões, 2 territórios, visita, endereço, 2 pontos, relato
    expect(out).toContain('Total: 11 documento(s)');
    expect(out).toContain('shared_lists.assignedTo: 3');
    expect(out).toContain('shared_lists.assignedName: 1');
    expect(out).toContain('closed_service_years: 2');
    expect(out).toContain('system_logs: 2');
    expect(out).toContain('shared_list_snapshots: 2');
    expect(out).toContain('addresses/history: 1');
    expect(out).toContain('settings/x | nota');
    expect(out).toContain('fantasma/pai/filhos/f1 | dono');
    expect(out).toContain('Storage:\n  NÃO VERIFICADO');
    for (const secret of [EMAIL, 'fulana@', 'Nome Antigo', 'Nome Novo', 'Gravado']) expect(out).not.toContain(secret);
});

it('--apply migra conforme o plano, sem tocar no histórico nem designar privilégio', async () => {
    const before = await dump();
    expect((await apply()).status).toBe(0);
    const after = await dump();

    expect(after[`users/${NEW}`]).toEqual({
        name: 'Nome Antigo', email: EMAIL, role: 'PUBLICADOR', roles: ['PUBLICADOR'], congregationId: 'congA',
        circuitId: 'C1', circuitCode: 'C1', permissions: { maps: { edit: true } }, preferences: { theme: 'dark' },
        notificationsEnabled: false, photoURL: 'https://example.com/foto.png', createdAt: DATE_OLD,
    });
    expect(after[`users/${OLD}`]).toEqual(before[`users/${OLD}`]);

    for (const id of ['terrA', 'terrB__h_v1', 'terrC']) {
        expect(after[`shared_lists/${id}`]).toMatchObject({ assignedTo: NEW, createdBy: NEW, updatedAt: DATE_OLD });
    }
    expect(after['shared_lists/terrA'].assignedName).toBe('Gravado');
    expect(after['shared_lists/terrC'].assignedName).toBe('Nome Antigo');

    // Com cartão ativo migra (sem duplicar); sem cartão ativo limpa
    expect(after['territories/terrA']).toEqual({ assignedTo: NEW, assignedToUsers: [NEW, 'outro'], updatedAt: DATE_OLD });
    expect(after['territories/terrB']).toEqual({ assignedTo: null, assignedToUsers: ['outro'], updatedAt: DATE_OLD });

    expect(after['visits/v1']).toMatchObject({ userId: NEW, userName: 'Gravado' });
    expect(after['addresses/a1'].lastVisitedBy).toBe(NEW);
    expect(after['bug_reports/b1'].userId).toBe(NEW);
    expect(after['witnessing_points/w1'].activeUsers).toEqual([{ uid: NEW, name: 'Gravado' }, { uid: 'outro', name: 'Outro' }]);
    expect(after['witnessing_points/w2'].activeUsers).toEqual([{ id: NEW, name: 'Gravado' }]);

    for (const path of [...HISTORY, 'settings/x', 'fantasma/pai/filhos/f1', 'circuits/C1', 'users/outro']) {
        expect(after[path]).toEqual(before[path]);
    }
});

it('a segunda execução com --apply não altera nada', async () => {
    await apply();
    const first = await dump();
    const { status, out } = await apply();

    expect(status).toBe(0);
    expect(out).toContain('Total: 0 documento(s)');
    expect(out).toContain('Sem alterações a fazer.');
    expect(await dump()).toEqual(first);
    expect(backups()).toHaveLength(1);
});

it('o backup fica fora do repositório, com permissão restrita e conteúdo conferível', async () => {
    await apply();
    const [file] = backups();
    expect(file.startsWith(process.cwd())).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const backup = JSON.parse(readFileSync(file, 'utf8'));
    expect(backup).toMatchObject({ operation: 'migrate', project: PROJECT, oldUid: OLD, newUid: NEW });
    expect(backup.entries).toHaveLength(11);
    const visit = backup.entries.find((e: { path: string }) => e.path === 'visits/v1');
    expect(visit.before).toEqual({
        userId: OLD, userName: 'Gravado',
        createdAt: { __type: 'timestamp', seconds: DATE_OLD.seconds, nanoseconds: 0 },
    });
    expect(visit.after).toEqual({ userId: NEW });
});

it('cria o perfil novo quando não existe, sem role', async () => {
    await db.doc(`users/${NEW}`).delete();
    expect((await apply()).status).toBe(0);
    const profile = (await data(`users/${NEW}`))!;
    expect(profile).toMatchObject({ name: 'Nome Antigo', email: EMAIL, congregationId: 'congA' });
    expect(profile).not.toHaveProperty('role');
    expect(profile).not.toHaveProperty('roles');

    // O rollback remove o que o script criou
    expect((await apply(`--rollback=${backups()[0]}`)).status).toBe(0);
    expect(await data(`users/${NEW}`)).toBeUndefined();
});

it('circuits.overseerId com o UID antigo para tudo, sem gravar', async () => {
    await db.doc('circuits/C1').update({ overseerId: OLD });
    const before = await dump();

    for (const result of [await migrate(), await apply()]) {
        expect(result.status).toBe(2);
        expect(result.out).toContain('circuits/C1 | overseerId');
        expect(result.out).toContain('Paulo');
    }
    expect(await dump()).toEqual(before);
    expect(backups()).toEqual([]);
});

describe('validações abortam sem gravar', () => {
    const refuses = async (args: string[], message: string) => {
        const before = await dump();
        const { status, out } = await run(args);
        expect(out).toContain(message);
        expect(status).toBe(1);
        expect(await dump()).toEqual(before);
        expect(backups()).toEqual([]);
    };
    const full = () => [...UIDS, '--apply', `--backup-dir=${backupDir}`];

    it('UIDs iguais', () => refuses([`--old-uid=${NEW}`, `--new-uid=${NEW}`], 'iguais'));
    it('UID novo inexistente no Auth', async () => {
        await auth.deleteUser(NEW);
        await refuses(full(), 'novo não existe');
    });
    it('UID antigo ainda no Auth', async () => {
        await auth.createUser({ uid: OLD, email: 'outra@example.com' });
        await refuses(full(), 'antigo ainda existe');
    });
    it('e-mail do perfil antigo divergente', async () => {
        await db.doc(`users/${OLD}`).update({ email: 'outra@example.com' });
        await refuses(full(), 'difere');
    });
    it('e-mail da conta nova não verificado', async () => {
        await auth.updateUser(NEW, { emailVerified: false });
        await refuses(full(), 'não está verificado');
    });
    it('--apply sem --backup-dir', () => refuses([...UIDS, '--apply'], 'exige --backup-dir'));
    it('backup dentro do repositório', async () => {
        await refuses([...UIDS, '--apply', '--backup-dir=scripts/../tmp-backup-teste'], 'dentro do repositório');
        expect(existsSync('tmp-backup-teste')).toBe(false);
    });
    it('argumento desconhecido', () => refuses([...UIDS, '--delet-old'], 'Argumento inválido'));
});

describe('--delete-old', () => {
    it('recusa antes da migração', async () => {
        const { status, out } = await apply('--delete-old');
        expect(status).toBe(1);
        expect(out).toContain('não está concluída');
        expect(await data(`users/${OLD}`)).toBeDefined();
    });

    it('simula sem apagar; com --apply apaga só o perfil antigo; o rollback o recria', async () => {
        await apply();
        const migrated = await dump();

        expect((await migrate('--delete-old')).status).toBe(0);
        expect(await dump()).toEqual(migrated);

        expect((await apply('--delete-old')).status).toBe(0);
        const { [`users/${OLD}`]: removed, ...rest } = migrated;
        expect(await dump()).toEqual(rest);

        const file = backups().find(f => f.includes('delete-old'))!;
        expect((await apply(`--rollback=${file}`)).status).toBe(0);
        expect(await data(`users/${OLD}`)).toEqual(removed);
    });
});

describe('--rollback', () => {
    it('simula sem gravar; com --apply restaura os campos', async () => {
        const original = await dump();
        await apply();
        const migrated = await dump();
        const [file] = backups();

        const simulation = await migrate(`--rollback=${file}`);
        expect(simulation.status).toBe(0);
        expect(simulation.out).toContain('A restaurar: 11');
        expect(await dump()).toEqual(migrated);

        expect((await apply(`--rollback=${file}`)).status).toBe(0);
        expect(await dump()).toEqual(original);
    });

    it('não sobrescreve documento modificado depois da migração', async () => {
        await apply();
        const [file] = backups();
        await db.doc('visits/v1').update({ notes: 'editada depois' });

        const { status, out } = await apply(`--rollback=${file}`);
        expect(status).toBe(0);
        expect(out).toContain('DECISÃO MANUAL (modificado depois): visits/v1');
        expect(await data('visits/v1')).toMatchObject({ userId: NEW, notes: 'editada depois' });
        expect((await data('bug_reports/b1'))!.userId).toBe(OLD);
    });
});

describe('Storage (servidor falso)', () => {
    let server: Server;
    let objects: Set<string>;
    let env: Record<string, string>;
    // Array.from, não [...objects]: com target es5 o ts-jest transforma o spread de um Set em []
    const stored = () => Array.from(objects).sort();

    beforeAll(done => {
        server = createServer((req, res) => {
            const url = new URL(req.url!, 'http://localhost');
            const name = (s: string) => decodeURIComponent(s);
            const json = (body: object) => {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify(body));
            };
            const rewrite = url.pathname.match(/\/o\/([^/]+)\/rewriteTo\/b\/[^/]+\/o\/([^/]+)$/);
            const object = url.pathname.match(/\/o\/([^/]+)$/);
            if (req.method === 'POST' && rewrite) {
                objects.add(name(rewrite[2]));
                return json({ done: true, resource: { name: name(rewrite[2]) } });
            }
            if (req.method === 'DELETE' && object) {
                objects.delete(name(object[1]));
                res.statusCode = 204;
                return res.end();
            }
            const prefix = url.searchParams.get('prefix') ?? '';
            return json({ items: Array.from(objects).filter(o => o.startsWith(prefix)).map(o => ({ name: o })) });
        }).listen(0, '127.0.0.1', done);
    });
    afterAll(done => {
        server.close(done);
    });
    beforeEach(() => {
        objects = new Set([`avatars/${OLD}`, `profiles/${OLD}/a.png`, `profiles/${OLD}/sub/b.png`]);
        env = { FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${(server.address() as AddressInfo).port}` };
    });

    it('simula sem copiar, copia profiles/ com --apply, mantém os originais e o rollback remove as cópias', async () => {
        const original = stored();
        expect(original).toHaveLength(3);
        const args = [...UIDS, '--bucket=demo-bucket'];

        const simulation = await run(args, env);
        expect(simulation.out).toContain('avatars/ do UID antigo: 1');
        expect(simulation.out).toContain('a copiar: 2');
        expect(stored()).toEqual(original);

        const applied = await run([...args, '--apply', `--backup-dir=${backupDir}`], env);
        expect(applied.out).toContain('2 de 2 objeto(s) copiado(s)');
        expect(stored()).toEqual([...original, `profiles/${NEW}/a.png`, `profiles/${NEW}/sub/b.png`].sort());

        const [file] = backups();
        await run([...args, `--rollback=${file}`, '--apply', `--backup-dir=${backupDir}`], env);
        expect(stored()).toEqual(original);
    });
});
