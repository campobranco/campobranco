import { readFileSync } from 'fs';

const source = (path: string) => readFileSync(path, 'utf8');

// Issue #21: o service worker do PWA não pode ir para o APK Capacitor nem
// interceptar requisições do WebView (capacitor://localhost).
describe('invariante PWA x Capacitor (issue #21)', () => {
    it('next.config.mjs desativa o PWA no build Capacitor e não auto-registra o SW', () => {
        const config = source('next.config.mjs');
        expect(config).toContain(
            'disable: process.env.NODE_ENV === "development" || process.env.CAPACITOR_BUILD === "true"',
        );
        // Registro é manual no layout, com guard nativo; o plugin não injeta o seu.
        expect(config).toContain('register: false');
    });

    it('workflows Android buildam com CAPACITOR_BUILD, limpam SW residual e falham se out/sw.js existir', () => {
        for (const workflow of [
            '.github/workflows/android-canary.yml',
            '.github/workflows/android-production.yml',
        ]) {
            const yml = source(workflow);
            expect(yml).toContain('CAPACITOR_BUILD: "true"');
            // Sem esta limpeza, um public/sw.js de build web anterior é copiado
            // para out/ mesmo com o PWA desativado (provado em build local).
            const cleanup = yml.indexOf('rm -f public/sw.js');
            const build = yml.indexOf('npm run build');
            const assertNoSw = yml.indexOf('test ! -e out/sw.js');
            expect(cleanup).toBeGreaterThan(-1);
            expect(build).toBeGreaterThan(cleanup);
            expect(assertNoSw).toBeGreaterThan(build);
        }
    });

    it('app/layout.tsx só registra /sw.js fora do Capacitor', () => {
        const layout = source('app/layout.tsx');
        const guard = layout.indexOf('window.Capacitor.isNativePlatform()');
        const register = layout.indexOf("navigator.serviceWorker.register('/sw.js'");
        expect(guard).toBeGreaterThan(-1);
        expect(register).toBeGreaterThan(guard);
        expect(layout).toContain('if (!isNative) {');
    });

    it('.gitignore cobre os artefatos gerados do SW para não serem versionados', () => {
        const gitignore = source('.gitignore');
        for (const pattern of [
            '/public/sw.js*',
            '/public/workbox-*.js*',
            '/public/swe-worker-*.js*',
            '/public/fallback-*.js*',
        ]) {
            expect(gitignore).toContain(pattern);
        }
    });
});
