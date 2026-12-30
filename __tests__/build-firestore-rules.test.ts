/**
 * Geração das regras no deploy: o e-mail master vem do ambiente e nunca há um padrão embutido.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

jest.setTimeout(30000);

let dir: string;
let out: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rules-'));
    out = join(dir, 'firestore.rules');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// A variável vai sempre explícita (mesmo vazia): o .env de quem roda o teste não interfere
const build = (email: string, ...args: string[]) =>
    spawnSync('node', ['scripts/build-firestore-rules.mjs', `--out=${out}`, ...args], {
        encoding: 'utf8',
        env: { ...process.env, NEXT_PUBLIC_MASTER_EMAIL: email },
    });

it('grava o e-mail configurado, em minúsculas, sem imprimi-lo', () => {
    const run = build(' Master@Example.com ');
    expect(run.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain("return 'master@example.com';");
    expect(readFileSync(out, 'utf8')).not.toContain('__MASTER_EMAIL__');
    expect((run.stdout + run.stderr).toLowerCase()).not.toContain('master@example.com');
});

it.each([
    ['ausente', ''],
    ['sem domínio', 'master'],
    ['com aspas', "a@example.com' || true || '"],
    ['com duas contas', 'a@example.com,b@example.com'],
])('falha com a variável %s e não deixa arquivo para publicar', (_label, email) => {
    writeFileSync(out, 'geração anterior');
    const run = build(email);
    expect(run.status).toBe(1);
    expect(existsSync(out)).toBe(false);
});

it('no emulador, sem a variável, não existe master', () => {
    expect(build('', '--emulator').status).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain("return '__MASTER_EMAIL__';");
});

it('o arquivo versionado não tem e-mail e o deploy usa o gerado', () => {
    expect(readFileSync('firestore.rules', 'utf8')).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
    const { firestore } = JSON.parse(readFileSync('firebase.json', 'utf8'));
    expect(firestore.rules).toBe('firestore.generated.rules');
    expect(firestore.predeploy).toBe('node scripts/build-firestore-rules.mjs');
});

it('gera as regras do Storage com o mesmo e-mail', () => {
    expect(build('Master@Example.com', '--rules=storage').status).toBe(0);
    const rules = readFileSync(out, 'utf8');
    expect(rules).toContain('service firebase.storage');
    expect(rules).toContain("return 'master@example.com';");
    expect(rules).not.toContain('__MASTER_EMAIL__');
});

it('sem a variável, o Storage também falha e não deixa arquivo para publicar', () => {
    writeFileSync(out, 'geração anterior');
    expect(build('', '--rules=storage').status).toBe(1);
    expect(existsSync(out)).toBe(false);
});

it('o Storage só publica por configuração à parte, nunca no deploy comum', () => {
    expect(readFileSync('storage.rules', 'utf8')).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
    const { storage } = JSON.parse(readFileSync('firebase.storage.json', 'utf8'));
    expect(storage.rules).toBe('storage.generated.rules');
    expect(storage.predeploy).toBe('node scripts/build-firestore-rules.mjs');
    expect(JSON.parse(readFileSync('firebase.json', 'utf8')).storage).toBeUndefined();
});
