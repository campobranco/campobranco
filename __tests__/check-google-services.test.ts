import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const valid = {
    project_info: { project_id: 'campo-branco' },
    client: [
        {
            client_info: { android_client_info: { package_name: 'com.campobranco.app' } },
            oauth_client: [
                { client_id: 'web.apps.googleusercontent.com', client_type: 3 },
                {
                    client_id: 'android.apps.googleusercontent.com',
                    client_type: 1,
                    android_info: { package_name: 'com.campobranco.app', certificate_hash: 'd383ec0e' },
                },
            ],
        },
    ],
};

function run(json: unknown, pkg: string, sha1?: string, projectId?: string): { ok: boolean; out: string } {
    const dir = mkdtempSync(join(tmpdir(), 'cb-gs-'));
    const file = join(dir, 'google-services.json');
    writeFileSync(file, JSON.stringify(json));
    try {
        const out = execFileSync(
            process.execPath,
            [join(process.cwd(), 'scripts/check-google-services.mjs'), file, pkg, ...(sha1 ? [sha1] : []), ...(projectId ? [projectId] : [])],
            { encoding: 'utf8' }
        );
        return { ok: true, out };
    } catch (e: any) {
        return { ok: false, out: `${e.stdout || ''}${e.stderr || ''}` };
    }
}

describe('check-google-services (login Google no APK)', () => {
    it('aceita JSON com pacote certo, cliente web e Android com SHA-1', () => {
        expect(run(valid, 'com.campobranco.app').ok).toBe(true);
    });

    it('rejeita pacote diferente do applicationId do build', () => {
        const r = run(valid, 'com.campobranco.app.canary');
        expect(r.ok).toBe(false);
        expect(r.out).toContain('com.campobranco.app.canary');
    });

    it('rejeita sem cliente web (default_web_client_id viraria placeholder)', () => {
        const json = structuredClone(valid);
        json.client[0].oauth_client = json.client[0].oauth_client.filter((o: any) => o.client_type !== 3);
        const r = run(json, 'com.campobranco.app');
        expect(r.ok).toBe(false);
        expect(r.out).toContain('client_type 3');
    });

    it('rejeita sem cliente Android (SHA-1 não registrado)', () => {
        const json = structuredClone(valid);
        json.client[0].oauth_client = json.client[0].oauth_client.filter((o: any) => o.client_type !== 1);
        const r = run(json, 'com.campobranco.app');
        expect(r.ok).toBe(false);
        expect(r.out).toContain('SHA-1');
    });

    it('rejeita SHA-1 de outra chave que não a que assina o APK', () => {
        const r = run(valid, 'com.campobranco.app', 'AA:BB:CC:DD');
        expect(r.ok).toBe(false);
        expect(r.out).toContain('SHA-1 da chave');
        expect(run(valid, 'com.campobranco.app', 'd3:83:ec:0e').ok).toBe(true);
    });

    it('rejeita JSON de outro projeto (canário pré-produção exige o de produção)', () => {
        const r = run(valid, 'com.campobranco.app', 'd3:83:ec:0e', 'campobrancodev');
        expect(r.ok).toBe(false);
        expect(r.out).toContain('campobrancodev');
        expect(run(valid, 'com.campobranco.app', 'd3:83:ec:0e', 'campo-branco').ok).toBe(true);
    });

    it('workflows Android validam o JSON injetado antes de buildar', () => {
        for (const wf of ['android-canary.yml', 'android-production.yml']) {
            const yml = readFileSync(join(process.cwd(), '.github/workflows', wf), 'utf8');
            expect(yml).toContain('scripts/check-google-services.mjs android/app/google-services.json');
            // Regressao v1.1.111: argumento extra no test -n quebrava o build de producao
            expect(yml).not.toMatch(/test -n "\$\w+" "\$\{\{/);
        }
    });
});
