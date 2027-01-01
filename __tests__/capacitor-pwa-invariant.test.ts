import { readFileSync } from 'fs';

const source = (path: string) => readFileSync(path, 'utf8');

// Issue #21: o service worker do PWA não pode ir para o APK Capacitor nem
// interceptar requisições do WebView (capacitor://localhost).
// Issue #13: um SW já registrado por um APK anterior precisa ser desregistrado
// e ter os caches limpos ao abrir o app nativo — impedir o registro novo
// (#21) não remove o registro antigo que já está no WebView instalado.
describe('invariante PWA x Capacitor (issues #21 e #13)', () => {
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

    it('app/layout.tsx desregistra SW antigo e limpa caches só no nativo (issue #13)', () => {
        const layout = source('app/layout.tsx');
        const webBranch = layout.indexOf('if (!isNative) {');
        const nativeBranch = layout.indexOf('} else {', webBranch);
        expect(webBranch).toBeGreaterThan(-1);
        expect(nativeBranch).toBeGreaterThan(webBranch);

        // Web intacta: registra o SW e nunca desregistra/limpa neste bloco.
        const web = layout.slice(webBranch, nativeBranch);
        expect(web).toContain("navigator.serviceWorker.register('/sw.js'");
        expect(web).not.toContain('unregister');
        expect(web).not.toContain('caches.delete');
        // Um único registro de SW no layout inteiro, e ele é o da web.
        expect(layout.match(/serviceWorker\.register\('\/sw\.js'/g)).toHaveLength(1);

        // Nativo: unregister de todos os registros + delete de todos os caches.
        const native = layout.slice(nativeBranch);
        expect(native).toContain('navigator.serviceWorker.getRegistrations()');
        expect(native).toContain('registration.unregister()');
        expect(native).toContain('caches.keys()');
        expect(native).toContain('caches.delete(name)');
        expect(native).not.toContain("register('/sw.js'");
    });

    it('limpeza nativa não depende da troca de versão do cache buster (issue #13)', () => {
        const layout = source('app/layout.tsx');
        // O cache buster só roda com lastVersion !== CURRENT_VERSION e pode
        // recarregar pelo timeout antes do unregister terminar (versão já
        // gravada), deixando o SW antigo para trás. A limpeza nativa precisa
        // existir fora desse bloco, no handler de load, a cada abertura.
        const versionGate = layout.indexOf('if (lastVersion !== CURRENT_VERSION)');
        const loadHandler = layout.indexOf("window.addEventListener('load'");
        const nativeCleanup = layout.lastIndexOf('navigator.serviceWorker.getRegistrations()');
        expect(versionGate).toBeGreaterThan(-1);
        expect(loadHandler).toBeGreaterThan(versionGate);
        expect(nativeCleanup).toBeGreaterThan(loadHandler);
        // Duas limpezas no layout: a do cache buster (web+nativo, na troca de
        // versão) e a nativa incondicional — uma não substitui a outra.
        expect(layout.match(/getRegistrations\(\)/g)).toHaveLength(2);
    });

    it('reload pós-limpeza nativa é único e só quando havia registro antigo (issue #13)', () => {
        const layout = source('app/layout.tsx');
        const native = layout.slice(layout.indexOf('} else {', layout.indexOf('if (!isNative) {')));
        // Só recarrega se havia SW controlando/registrado; sem SW antigo, a
        // abertura nativa não recarrega nem pisca.
        expect(native).toContain('navigator.serviceWorker.controller');
        expect(native).toContain('if (!hadRegistration) return;');
        // Guard de sessão antes do reload: sem ele, um unregister que falhasse
        // viraria loop de reload a cada abertura.
        const guard = native.indexOf("sessionStorage.getItem('cbNativeSwCleaned')");
        const reload = native.indexOf('window.location.reload()');
        expect(guard).toBeGreaterThan(-1);
        expect(reload).toBeGreaterThan(guard);
        expect(native.match(/window\.location\.reload\(\)/g)).toHaveLength(1);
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
