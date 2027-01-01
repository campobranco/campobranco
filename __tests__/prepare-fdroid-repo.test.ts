import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const script = join(process.cwd(), 'scripts', 'prepare-fdroid-repo.mjs');
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');

function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'fdroid-repo-'));
    const published = join(root, 'published');
    const out = join(root, 'fdroid');
    mkdirSync(published, { recursive: true });
    const apks: Record<string, string> = {
        'CampoBranco-v1.1.96.apk': 'apk-producao',
        'CampoBranco-Canary-v1.1.100.apk': 'apk-canario-velho',
        'CampoBranco-Canary-v1.1.101.apk': 'apk-canario-novo',
        'CampoBranco-Dev-v1.1.102.apk': 'apk-dev',
    };
    for (const [name, content] of Object.entries(apks)) writeFileSync(join(published, name), content);
    const pkg = (packageName: string, apkName: string, versionCode: number, versionName: string) => ({
        packageName, apkName, versionCode, versionName, hashType: 'sha256', hash: sha256(apks[apkName]),
    });
    writeFileSync(join(published, 'index-v1.json'), JSON.stringify({
        repo: { name: 'Campo Branco', address: 'https://exemplo/repo' },
        packages: {
            'com.campobranco.app': [pkg('com.campobranco.app', 'CampoBranco-v1.1.96.apk', 36, '1.1.96')],
            'com.campobranco.app.canary': [
                pkg('com.campobranco.app.canary', 'CampoBranco-Canary-v1.1.100.apk', 10, '1.1.100'),
                pkg('com.campobranco.app.canary', 'CampoBranco-Canary-v1.1.101.apk', 11, '1.1.101'),
            ],
            'com.campobranco.app.dev': [pkg('com.campobranco.app.dev', 'CampoBranco-Dev-v1.1.102.apk', 12, '1.1.102')],
        },
    }));
    const run = (current: string) => execFileSync('node', [
        script, '--current', current,
        '--repo-url', pathToFileURL(published).href,
        '--out', out,
    ], { encoding: 'utf8' });
    return { published, out, run };
}

describe('prepare-fdroid-repo (repositorio unico, tres pacotes)', () => {
    it('publicando o dev, preserva producao e canario mais recente', () => {
        const { out, run } = fixture();
        run('com.campobranco.app.dev');
        expect(readFileSync(join(out, 'repo', 'CampoBranco-v1.1.96.apk'), 'utf8')).toBe('apk-producao');
        expect(readFileSync(join(out, 'repo', 'CampoBranco-Canary-v1.1.101.apk'), 'utf8')).toBe('apk-canario-novo');
        expect(existsSync(join(out, 'repo', 'CampoBranco-Canary-v1.1.100.apk'))).toBe(false);
        expect(existsSync(join(out, 'repo', 'CampoBranco-Dev-v1.1.102.apk'))).toBe(false);
    });

    it('escreve metadados dos tres pacotes', () => {
        const { out, run } = fixture();
        run('com.campobranco.app');
        for (const name of ['com.campobranco.app', 'com.campobranco.app.canary', 'com.campobranco.app.dev']) {
            const yml = readFileSync(join(out, 'metadata', `${name}.yml`), 'utf8');
            expect(yml).toContain('License: MIT');
            expect(yml).toContain('Categories:');
        }
        expect(readFileSync(join(out, 'metadata', 'com.campobranco.app.canary.yml'), 'utf8'))
            .toContain('Campo Branco Canary');
    });

    it('para alto se o APK publicado nao confere com o hash do indice', () => {
        const { published, run } = fixture();
        writeFileSync(join(published, 'CampoBranco-v1.1.96.apk'), 'adulterado');
        expect(() => run('com.campobranco.app.dev')).toThrow();
    });
});
