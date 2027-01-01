import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(process.cwd(), 'scripts', 'build-assetlinks.mjs');
const FP = 'aa'.repeat(32);
const FP_COLON = FP.match(/.{2}/g)!.join(':').toUpperCase();

function run(env: Record<string, string>) {
    const cwd = mkdtempSync(join(tmpdir(), 'assetlinks-'));
    const out = join(cwd, 'public', '.well-known', 'assetlinks.json');
    const runIt = (extra: Record<string, string>) => execFileSync('node', [script], {
        cwd,
        env: { ...process.env, ANDROID_PACKAGE_NAME: '', CAPACITOR_APP_ID: '', ANDROID_SHA256_FINGERPRINTS: '', ...extra },
        encoding: 'utf8',
    });
    return { cwd, out, stdout: runIt(env), runIt };
}

describe('build-assetlinks', () => {
    it('sem fingerprints, não gera arquivo (fork sem App Links)', () => {
        const { out, stdout } = run({});
        expect(existsSync(out)).toBe(false);
        expect(stdout).toMatch(/não gerado/);
        expect(existsSync(run({ ANDROID_PACKAGE_NAME: 'com.exemplo.app' }).out)).toBe(false);
    });

    it('fingerprints sem pacote é erro, não assetlinks pela metade', () => {
        expect(() => run({ ANDROID_SHA256_FINGERPRINTS: FP })).toThrow();
    });

    it('gera assetlinks normalizado e sem duplicar fingerprint', () => {
        const { out } = run({
            CAPACITOR_APP_ID: 'com.exemplo.app',
            ANDROID_SHA256_FINGERPRINTS: `${FP}, ${FP.toUpperCase()}`,
        });
        expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual([{
            relation: ['delegate_permission/common.handle_all_urls'],
            target: {
                namespace: 'android_app',
                package_name: 'com.exemplo.app',
                sha256_cert_fingerprints: [FP_COLON],
            },
        }]);
    });

    it('rejeita pacote e fingerprint inválidos', () => {
        expect(() => run({ ANDROID_PACKAGE_NAME: 'sem-pacote', ANDROID_SHA256_FINGERPRINTS: FP })).toThrow();
        expect(() => run({ ANDROID_PACKAGE_NAME: 'com.exemplo.app', ANDROID_SHA256_FINGERPRINTS: 'xyz' })).toThrow();
    });

    it('remove o arquivo gerado antes quando as variáveis somem', () => {
        const { out, runIt } = run({ ANDROID_PACKAGE_NAME: 'com.exemplo.app', ANDROID_SHA256_FINGERPRINTS: FP });
        expect(existsSync(out)).toBe(true);
        writeFileSync(out, 'velho');
        runIt({});
        expect(existsSync(out)).toBe(false);
    });
});
