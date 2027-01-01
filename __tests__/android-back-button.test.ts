import { readFileSync } from 'fs';
import {
    ANDROID_BACK_FALLBACK_PATH,
    isAndroidBackHomePath,
    resolveAndroidBackAction,
} from '@/lib/android-back-button';

const source = (path: string) => readFileSync(path, 'utf8');

// Issue #16: botão voltar físico/gesto do Android fechava o app em vez de
// voltar na navegação. Correção: listener `backButton` do @capacitor/app
// no layout (componente cliente) decidindo pela lógica pura abaixo.
describe('resolveAndroidBackAction (issue #16)', () => {
    it('tela interna com histórico volta uma tela', () => {
        expect(resolveAndroidBackAction({ pathname: '/dashboard/cards', canGoBack: true })).toBe('back');
        expect(resolveAndroidBackAction({ pathname: '/my-maps/territory', canGoBack: true })).toBe('back');
        expect(resolveAndroidBackAction({ pathname: '/settings', canGoBack: true })).toBe('back');
    });

    it('tela inicial minimiza, mesmo havendo histórico (não volta para o login)', () => {
        for (const pathname of ['/', '/dashboard', '/login']) {
            expect(resolveAndroidBackAction({ pathname, canGoBack: true })).toBe('minimize');
            expect(resolveAndroidBackAction({ pathname, canGoBack: false })).toBe('minimize');
        }
    });

    it('tela interna sem histórico (deep link) vai para a inicial, não minimiza', () => {
        expect(resolveAndroidBackAction({ pathname: '/dashboard/cards', canGoBack: false })).toBe('home');
        expect(resolveAndroidBackAction({ pathname: '/share', canGoBack: false })).toBe('home');
        expect(ANDROID_BACK_FALLBACK_PATH).toBe('/dashboard');
    });

    it('barra final não muda a tela e pathname ausente não é tela inicial', () => {
        expect(isAndroidBackHomePath('/dashboard/')).toBe(true);
        expect(resolveAndroidBackAction({ pathname: '/dashboard/', canGoBack: true })).toBe('minimize');
        expect(resolveAndroidBackAction({ pathname: null, canGoBack: true })).toBe('back');
        expect(resolveAndroidBackAction({ pathname: undefined, canGoBack: false })).toBe('home');
        expect(resolveAndroidBackAction({ pathname: '', canGoBack: false })).toBe('home');
    });

    it('sub-rota do dashboard não é tela inicial', () => {
        expect(isAndroidBackHomePath('/dashboard/cards')).toBe(false);
        expect(isAndroidBackHomePath('/login/extra')).toBe(false);
    });
});

describe('plugin @capacitor/app instalado e sincronizado (issue #16)', () => {
    it('package.json declara @capacitor/app no major 8, junto do core 8.x', () => {
        const pkg = JSON.parse(source('package.json'));
        expect(pkg.dependencies['@capacitor/core']).toMatch(/^\^8\./);
        expect(pkg.dependencies['@capacitor/app']).toMatch(/^\^8\./);
    });

    it('package-lock resolve o app no major 8 com peer de core 8 (não 9)', () => {
        const lock = JSON.parse(source('package-lock.json'));
        const entry = lock.packages['node_modules/@capacitor/app'];
        expect(entry).toBeDefined();
        expect(entry.version).toMatch(/^8\./);
        expect(entry.peerDependencies['@capacitor/core']).toBe('>=8.0.0');
    });

    it('cap sync registrou o plugin app no projeto Android', () => {
        const settings = source('android/capacitor.settings.gradle');
        const build = source('android/app/capacitor.build.gradle');
        expect(settings).toContain("include ':capacitor-app'");
        expect(settings).toContain(
            "project(':capacitor-app').projectDir = new File('../node_modules/@capacitor/app/android')",
        );
        expect(build).toContain("implementation project(':capacitor-app')");
    });

    it('layout monta o listener e ele minimiza em vez de fechar o app', () => {
        const layout = source('app/layout.tsx');
        expect(layout).toContain("import AndroidBackButton from './components/AndroidBackButton';");
        expect(layout).toContain('<AndroidBackButton />');

        const component = source('app/components/AndroidBackButton.tsx');
        expect(component).toContain("App.addListener('backButton'");
        expect(component).toContain('App.minimizeApp()');
        expect(component).toContain('router.back()');
        expect(component).not.toContain('App.exitApp');
        // Fora do Android nativo (web/PWA/iOS) nenhum listener é registrado.
        expect(component).toContain('Capacitor.isNativePlatform()');
        expect(component).toContain("Capacitor.getPlatform() !== 'android'");
    });
});
