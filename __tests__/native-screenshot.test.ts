import { readFileSync } from 'fs';
import { join } from 'path';
import { captureNativeScreenshot } from '../lib/native-screenshot';

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('captura nativa de tela (relato de bug no APK)', () => {
    it('Android nativo devolve data URL JPEG do plugin', async () => {
        await expect(captureNativeScreenshot({
            isNative: true,
            platform: 'android',
            capture: async () => ({ base64: 'abc123' }),
        })).resolves.toBe('data:image/jpeg;base64,abc123');
    });

    it('web e iOS nao chamam o plugin', async () => {
        const capture = jest.fn(async () => ({ base64: 'x' }));
        await expect(captureNativeScreenshot({
            isNative: false, platform: 'web', capture,
        })).resolves.toBeNull();
        await expect(captureNativeScreenshot({
            isNative: true, platform: 'ios', capture,
        })).resolves.toBeNull();
        expect(capture).not.toHaveBeenCalled();
    });

    it('falha ou retorno vazio do plugin vira null, sem lancar', async () => {
        await expect(captureNativeScreenshot({
            isNative: true,
            platform: 'android',
            capture: async () => { throw new Error('PixelCopy falhou'); },
        })).resolves.toBeNull();
        await expect(captureNativeScreenshot({
            isNative: true,
            platform: 'android',
            capture: async () => ({ base64: '' }),
        })).resolves.toBeNull();
    });

    it('plugin Android registrado e capturando com PixelCopy reduzido', () => {
        const plugin = source(
            'android/app/src/main/java/com/campobranco/app/ScreenshotPlugin.java');
        expect(plugin).toContain('@CapacitorPlugin(name = "Screenshot")');
        expect(plugin).toContain('PixelCopy.request');
        expect(plugin).toContain('MAX_WIDTH = 720');

        const main = source(
            'android/app/src/main/java/com/campobranco/app/MainActivity.java');
        expect(main).toContain('registerPlugin(ScreenshotPlugin.class)');
    });

    it('botao tenta nativo antes de getDisplayMedia/html2canvas e nao bloqueia o relato', () => {
        const button = source('app/components/FloatingReportButton.tsx');
        const native = button.indexOf('captureScreenshotNative()');
        const display = button.indexOf('captureScreenViaDisplayMedia()', native);
        const canvas = button.indexOf('html2canvas(document.documentElement');
        expect(native).toBeGreaterThan(-1);
        expect(display).toBeGreaterThan(native);
        expect(canvas).toBeGreaterThan(display);
        // Sem captura, o modal abre sem imagem em vez de travar o relato.
        expect(button).toContain('setScreenshot(null);\n            setIsOpen(true);');
    });
});
