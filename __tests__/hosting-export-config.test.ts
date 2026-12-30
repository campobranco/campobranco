/**
 * Invariantes de exportação estática e deploy no Firebase Hosting.
 * Evita regressão para o modo experimental `webframeworks`, que rodava `next build`
 * sem `--webpack` (sem gerar `sw.js`) e ignorava `out/` (sem publicar `__next.*.txt`).
 */
import { readFileSync } from 'fs';

describe('configuração de exportação estática e Firebase Hosting', () => {
    it('firebase.json publica o diretório out/ com cleanUrls nos targets prod e dev', () => {
        const config = JSON.parse(readFileSync('firebase.json', 'utf8'));
        expect(Array.isArray(config.hosting)).toBe(true);

        const targets = config.hosting.map((entry: any) => entry.target);
        expect(targets).toEqual(expect.arrayContaining(['prod', 'dev']));

        for (const entry of config.hosting) {
            expect(entry.public).toBe('out');
            expect(entry.cleanUrls).toBe(true);
            expect(entry.trailingSlash).toBe(false);
            expect(entry.source).toBeUndefined();
            expect(entry.frameworksBackend).toBeUndefined();
            expect(entry.ignore).toContain('!**/.well-known/**');
        }
    });

    it('package.json usa --webpack no build e executa build antes do deploy de hosting', () => {
        const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
        expect(pkg.scripts.build).toBe('next build --webpack');

        for (const scriptName of ['deploy:hosting', 'deploy'] as const) {
            const cmd: string = pkg.scripts[scriptName];
            const buildIdx = cmd.indexOf('npm run build');
            const deployIdx = cmd.indexOf('firebase deploy');
            expect(buildIdx).toBeGreaterThanOrEqual(0);
            expect(deployIdx).toBeGreaterThan(buildIdx);
        }
    });

    it.each([
        '.github/workflows/staging.yml',
        '.github/workflows/production.yml',
    ])('%s faz npm run build, valida out/sw.js e não usa webframeworks', (workflowPath) => {
        const yaml = readFileSync(workflowPath, 'utf8');
        expect(yaml).not.toContain('FIREBASE_CLI_EXPERIMENTS: webframeworks');
        expect(yaml).not.toContain('webframeworks');

        const buildIdx = yaml.indexOf('npm run build');
        const swCheckIdx = yaml.indexOf('test -f out/sw.js');
        const deployIdx = yaml.indexOf('FirebaseExtended/action-hosting-deploy');

        expect(buildIdx).toBeGreaterThanOrEqual(0);
        expect(swCheckIdx).toBeGreaterThan(buildIdx);
        expect(deployIdx).toBeGreaterThan(swCheckIdx);
    });
});
