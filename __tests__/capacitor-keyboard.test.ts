import { readFileSync } from 'fs';

const source = (path: string) => readFileSync(path, 'utf8');

// Issue #17: teclado Android empurrava rodapés fixos (BottomNav
// `fixed bottom-0`) para cima dos formulários.
// Decisão: KeyboardResize.None (Ionic só redimensiona `ion-app`, que o
// app não usa; Body encolhe só o <body> e conflita com páginas
// `min-h-screen` e modais `fixed inset-0`/`max-h-[90dvh]`).
// A tipagem do plugin declara `resize` como iOS-only, então no Android
// a invariante real é `windowSoftInputMode="adjustPan"` no manifesto:
// a janela não redimensiona (o rodapé fixo não reancora no topo do
// teclado) e o sistema só desloca a janela para revelar o campo focado,
// em vez de `adjustNothing`, que poderia deixar o input coberto.
describe('teclado não empurra rodapés fixos (issue #17)', () => {
    it('package.json declara @capacitor/keyboard no major 8, junto do core 8.x', () => {
        const pkg = JSON.parse(source('package.json'));
        expect(pkg.dependencies['@capacitor/core']).toMatch(/^\^8\./);
        expect(pkg.dependencies['@capacitor/keyboard']).toMatch(/^\^8\./);
    });

    it('package-lock resolve o keyboard no major 8 com peer de core 8 (não 9)', () => {
        const lock = JSON.parse(source('package-lock.json'));
        const entry = lock.packages['node_modules/@capacitor/keyboard'];
        expect(entry).toBeDefined();
        expect(entry.version).toMatch(/^8\./);
        expect(entry.peerDependencies['@capacitor/core']).toBe('>=8.0.0');
    });

    it('capacitor.config fixa KeyboardResize.None sem resize em tela cheia', () => {
        const config = source('capacitor.config.ts');
        expect(config).toContain("resize: 'none' as KeyboardResize");
        expect(config).toContain('resizeOnFullScreen: false');
        expect(config).not.toContain('KeyboardResize.Body');
        expect(config).not.toContain('KeyboardResize.Ionic');
        expect(config).not.toContain('KeyboardResize.Native');
    });

    it('AndroidManifest usa adjustPan e nunca adjustResize', () => {
        const manifest = source('android/app/src/main/AndroidManifest.xml');
        expect(manifest).toContain('android:windowSoftInputMode="adjustPan"');
        expect(manifest).not.toContain('adjustResize');
    });

    it('cap sync registrou o plugin keyboard no projeto Android', () => {
        const settings = source('android/capacitor.settings.gradle');
        const build = source('android/app/capacitor.build.gradle');
        expect(settings).toContain("include ':capacitor-keyboard'");
        expect(settings).toContain(
            "project(':capacitor-keyboard').projectDir = new File('../node_modules/@capacitor/keyboard/android')",
        );
        expect(build).toContain("implementation project(':capacitor-keyboard')");
    });
});
