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
            expect(entry.trailingSlash).toBe(true);
            expect(entry.source).toBeUndefined();
            expect(entry.frameworksBackend).toBeUndefined();
            expect(entry.ignore).toContain('!**/.well-known/**');
        }
    });

    it('next.config.mjs exporta em pastas com trailingSlash (issue #11, reload no APK)', () => {
        const config = readFileSync('next.config.mjs', 'utf8');
        // dashboard/index.html em vez de dashboard.html: o servidor local do
        // Capacitor resolve /dashboard/ no reload/restauração do WebView.
        // Precisa casar com o trailingSlash: true do firebase.json (acima),
        // senão o Hosting redireciona para a forma que não existe em out/.
        expect(config).toContain('trailingSlash: true');
        expect(config).not.toContain('trailingSlash: false');
    });

    it('package.json usa --webpack no build e não tem deploy direto (só via Actions)', () => {
        const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
        expect(pkg.scripts.build).toBe('next build --webpack');

        // v1.1.73: deploy direto removido; staging/produção só pelos workflows (testados abaixo)
        expect(pkg.scripts.deploy).toBeUndefined();
        expect(pkg.scripts['deploy:hosting']).toBeUndefined();
        for (const cmd of Object.values(pkg.scripts) as string[]) {
            expect(cmd).not.toContain('firebase deploy');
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

        // next-pwa emite em public/ (dest) e o export copia para out/ (publicado):
        // os dois precisam existir, senão o registro de /sw.js recebe 404.
        const publicSwCheckIdx = yaml.indexOf('test -f public/sw.js');
        expect(publicSwCheckIdx).toBeGreaterThan(buildIdx);
        expect(deployIdx).toBeGreaterThan(publicSwCheckIdx);
    });

    it.each([
        '.github/workflows/staging.yml',
        '.github/workflows/production.yml',
    ])('%s só publica depois do gate de testes no mesmo commit (issue #28)', (workflowPath) => {
        const yaml = readFileSync(workflowPath, 'utf8');

        // Job de gate com lint + unit + contracts + i18n, e deploy dependendo dele.
        for (const gate of ['npm run lint', 'npm run test:unit', 'npm run contracts:check', 'npm run i18n:check']) {
            expect(yaml).toContain(gate);
        }
        expect(yaml).toMatch(/build_and_deploy:\s*\n\s+needs: tests/);

        // O gate roda antes do build/deploy no arquivo (job tests vem primeiro).
        expect(yaml.indexOf('npm run i18n:check')).toBeLessThan(yaml.indexOf('npm run build'));
    });

    it.each([
        '.github/workflows/staging.yml',
        '.github/workflows/production.yml',
        '.github/workflows/playwright.yml',
        '.github/workflows/android-canary.yml',
        '.github/workflows/android-production.yml',
    ])('%s instala com npm ci, sem fallback que mascare lockfile quebrado (issue #28)', (workflowPath) => {
        const yaml = readFileSync(workflowPath, 'utf8');
        expect(yaml).toContain('npm ci');
        expect(yaml).not.toContain('npm install');
        expect(yaml).not.toContain('npm ci ||');
    });

    it('playwright.yml roda i18n:check no CI (issue #28)', () => {
        const yaml = readFileSync('.github/workflows/playwright.yml', 'utf8');
        expect(yaml).toContain('npm run i18n:check');
    });
});
