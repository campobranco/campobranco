import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

// O executor importa os plugins; nos testes as dependências são injetadas,
// então os módulos nativos são substituídos por dublês inertes.
jest.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false },
}));
jest.mock('@capacitor/browser', () => ({
    Browser: { open: jest.fn(async () => undefined) },
}));

import { resolveExternalUrl } from '@/lib/external-url';
import {
    handleExternalLinkClick,
    openExternalUrl,
    type OpenExternalUrlDeps,
} from '@/lib/open-external-url';

const source = (path: string) => readFileSync(path, 'utf8');

function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return tsxFiles(path);
        return path.endsWith('.tsx') ? [path] : [];
    });
}

function fakeDeps(overrides: Partial<OpenExternalUrlDeps> = {}): OpenExternalUrlDeps & {
    browserOpen: jest.Mock;
    windowOpen: jest.Mock;
    assignLocation: jest.Mock;
} {
    return {
        isNative: true,
        currentOrigin: 'https://localhost',
        browserOpen: jest.fn(async () => undefined),
        windowOpen: jest.fn(() => ({})),
        assignLocation: jest.fn(),
        ...overrides,
    } as OpenExternalUrlDeps & {
        browserOpen: jest.Mock;
        windowOpen: jest.Mock;
        assignLocation: jest.Mock;
    };
}

// Issue #14: link externo no APK (WebView) sequestrava a tela do app.
// Regra: http(s) externo abre fora (Browser.open no nativo, aba noopener
// na web), esquema de aplicativo vai para o app dono dele, link interno
// continua interno e esquema perigoso não abre nada.
describe('resolveExternalUrl (issue #14)', () => {
    it('http(s) externo: Browser.open no nativo, aba nova na web', () => {
        for (const url of [
            'https://www.google.com/maps/search/?api=1&query=Catanduva',
            'https://waze.com/ul?ll=-21.1,-48.9&navigate=yes',
            'https://github.com/campobranco/campobranco',
            'http://example.com/rota',
        ]) {
            expect(resolveExternalUrl(url, { isNative: true, currentOrigin: 'https://localhost' }).action).toBe('browser');
            expect(resolveExternalUrl(url, { isNative: false, currentOrigin: 'https://campobrancodev.web.app' }).action).toBe('window');
        }
    });

    it('protocol-relative é externo https', () => {
        const resolved = resolveExternalUrl('//waze.com/ul?q=x', { isNative: true });
        expect(resolved).toEqual({ action: 'browser', url: 'https://waze.com/ul?q=x' });
    });

    it('esquema de aplicativo vai para o app dono dele, nunca para o Custom Tab', () => {
        for (const url of [
            'mailto:suporte@example.com',
            'tel:+5517999999999',
            'geo:0,0?q=Catanduva',
            'waze://?ll=-21.1,-48.9&navigate=yes',
            'maps://?q=Catanduva',
        ]) {
            expect(resolveExternalUrl(url, { isNative: true }).action).toBe('app-scheme');
            expect(resolveExternalUrl(url, { isNative: false }).action).toBe('app-scheme');
        }
    });

    it('link interno nunca é externo: relativo ou mesmo host', () => {
        for (const url of ['/legal/terms', '/dashboard', 'legal/privacy']) {
            expect(resolveExternalUrl(url, { isNative: true }).action).toBe('internal');
            expect(resolveExternalUrl(url, { isNative: false }).action).toBe('internal');
        }
        expect(resolveExternalUrl('https://localhost/legal/terms', {
            isNative: true,
            currentOrigin: 'https://localhost',
        }).action).toBe('internal');
        expect(resolveExternalUrl('https://campobrancodev.web.app/legal/terms', {
            isNative: false,
            currentOrigin: 'https://campobrancodev.web.app',
        }).action).toBe('internal');
    });

    it('vazio, placeholder e esquema perigoso/desconhecido são rejeitados', () => {
        for (const url of [
            '',
            '   ',
            '#',
            null,
            undefined,
            'javascript:alert(1)',
            'data:text/html;base64,PHNjcmlwdD4=',
            'file:///etc/passwd',
            'intent://scan#Intent;scheme=zxing;end',
            'ftp://example.com/arquivo',
        ]) {
            expect(resolveExternalUrl(url, { isNative: true }).action).toBe('reject');
            expect(resolveExternalUrl(url, { isNative: false }).action).toBe('reject');
        }
    });
});

describe('openExternalUrl (issue #14)', () => {
    it('nativo abre http(s) externo com Browser.open, sem tocar na tela do app', async () => {
        const deps = fakeDeps();
        await expect(openExternalUrl('https://waze.com/ul?q=x&navigate=yes', deps)).resolves.toBe(true);
        expect(deps.browserOpen).toHaveBeenCalledWith('https://waze.com/ul?q=x&navigate=yes');
        expect(deps.windowOpen).not.toHaveBeenCalled();
        expect(deps.assignLocation).not.toHaveBeenCalled();
    });

    it('web abre aba nova (o noopener é do executor real, conferido na fonte)', async () => {
        const deps = fakeDeps({ isNative: false, currentOrigin: 'https://campobrancodev.web.app' });
        await expect(openExternalUrl('https://github.com/campobranco/campobranco', deps)).resolves.toBe(true);
        expect(deps.windowOpen).toHaveBeenCalledWith('https://github.com/campobranco/campobranco');
        expect(deps.browserOpen).not.toHaveBeenCalled();
    });

    it('esquema de aplicativo é entregue ao sistema nos dois ambientes', async () => {
        for (const isNative of [true, false]) {
            const deps = fakeDeps({ isNative });
            await expect(openExternalUrl('mailto:suporte@example.com', deps)).resolves.toBe(true);
            await expect(openExternalUrl('geo:0,0?q=Catanduva', deps)).resolves.toBe(true);
            expect(deps.assignLocation).toHaveBeenCalledTimes(2);
            expect(deps.browserOpen).not.toHaveBeenCalled();
        }
    });

    it('interno e rejeitado não abrem nada', async () => {
        const deps = fakeDeps();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(openExternalUrl('/legal/terms', deps)).resolves.toBe(false);
        await expect(openExternalUrl('javascript:alert(1)', deps)).resolves.toBe(false);
        await expect(openExternalUrl('', deps)).resolves.toBe(false);
        expect(deps.browserOpen).not.toHaveBeenCalled();
        expect(deps.windowOpen).not.toHaveBeenCalled();
        expect(deps.assignLocation).not.toHaveBeenCalled();
        (console.error as jest.Mock).mockRestore();
    });

    it('Browser.open rejeitando entrega ao sistema em vez de sequestrar a tela', async () => {
        const deps = fakeDeps({
            browserOpen: jest.fn(async () => { throw new Error('sem Custom Tab'); }),
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(openExternalUrl('https://www.google.com/maps/search/?api=1&query=x', deps)).resolves.toBe(true);
        expect(deps.assignLocation).toHaveBeenCalledWith('https://www.google.com/maps/search/?api=1&query=x');
        (console.error as jest.Mock).mockRestore();
    });

    it('aba bloqueada na web falha alto, sem navegar a página atual', async () => {
        const deps = fakeDeps({
            isNative: false,
            currentOrigin: 'https://campobrancodev.web.app',
            windowOpen: jest.fn(() => null),
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(openExternalUrl('https://example.com', deps)).resolves.toBe(false);
        expect(deps.assignLocation).not.toHaveBeenCalled();
        (console.error as jest.Mock).mockRestore();
    });
});

describe('handleExternalLinkClick (issue #14)', () => {
    const click = (overrides: Record<string, unknown> = {}) => ({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: jest.fn(),
        ...overrides,
    });

    it('clique comum em externo intercepta e abre pelo helper', () => {
        const deps = fakeDeps();
        const event = click();
        handleExternalLinkClick(event, 'https://github.com/campobranco/campobranco', undefined, deps);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(deps.browserOpen).toHaveBeenCalledWith('https://github.com/campobranco/campobranco');
    });

    it('clique com modificador ou botão do meio segue o padrão do navegador', () => {
        const deps = fakeDeps({ isNative: false });
        for (const overrides of [{ ctrlKey: true }, { metaKey: true }, { button: 1 }]) {
            const event = click(overrides);
            handleExternalLinkClick(event, 'https://example.com', undefined, deps);
            expect(event.preventDefault).not.toHaveBeenCalled();
        }
        expect(deps.windowOpen).not.toHaveBeenCalled();
    });

    it('interno na web mantém o _blank; no nativo navega dentro do app', () => {
        const webDeps = fakeDeps({ isNative: false, currentOrigin: 'https://campobrancodev.web.app' });
        const webEvent = click();
        const onInternal = jest.fn();
        handleExternalLinkClick(webEvent, '/legal/terms', onInternal, webDeps);
        expect(webEvent.preventDefault).not.toHaveBeenCalled();
        expect(onInternal).not.toHaveBeenCalled();

        const nativeDeps = fakeDeps();
        const nativeEvent = click();
        handleExternalLinkClick(nativeEvent, '/legal/terms', onInternal, nativeDeps);
        expect(nativeEvent.preventDefault).toHaveBeenCalled();
        expect(onInternal).toHaveBeenCalledWith('/legal/terms');
        expect(nativeDeps.browserOpen).not.toHaveBeenCalled();
    });
});

describe('inventário de links externos (issue #14)', () => {
    const files = [...tsxFiles('app'), ...tsxFiles('components')];

    it('nenhum window.open solto em app/components: tudo passa pelo helper', () => {
        const offenders = files.filter((file) => source(file).includes('window.open('));
        expect(offenders).toEqual([]);
    });

    it('todo target=_blank é interceptado pelo helper, exceto o screenshot (data URL)', () => {
        for (const file of files) {
            const content = source(file);
            const blanks = content.split('target="_blank"').length - 1;
            if (blanks === 0) continue;
            if (file.endsWith(join('admin', 'reports', 'page.tsx'))) {
                // Screenshot de relato é imagem embutida (data:), não link
                // externo: o helper rejeita data: de propósito.
                expect(blanks).toBe(1);
                continue;
            }
            const handled = content.split('handleExternalLinkClick').length - 1;
            // -1 do import; cada âncora _blank tem seu onClick (pode haver
            // handler a mais em âncora sem _blank, ex.: mailto de suporte).
            expect(handled - 1).toBeGreaterThanOrEqual(blanks);
        }
    });

    it('executor usa Browser.open no nativo e window.open noopener na web', () => {
        const executor = source('lib/open-external-url.ts');
        expect(executor).toContain("from '@capacitor/browser'");
        expect(executor).toContain('Browser.open({ url })');
        expect(executor).toContain("window.open(url, '_blank', 'noopener,noreferrer')");
        expect(executor).toContain('Capacitor.isNativePlatform()');
    });

    it('plugin @capacitor/browser registrado no Android', () => {
        expect(source('android/capacitor.settings.gradle')).toContain('capacitor-browser');
        expect(source('android/app/capacitor.build.gradle')).toContain('capacitor-browser');
    });

    it('compartilhar não foi tocado: navigator.share continua onde estava', () => {
        expect(source('app/dashboard/cards/page.tsx')).toContain('navigator.share(');
        expect(source('app/share-setup/page.tsx')).toContain('navigator.share(');
    });
});
