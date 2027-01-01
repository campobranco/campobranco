// Captura de tela nativa (Android) para o relato de bug.
//
// No WebView do Capacitor nao existe getDisplayMedia e o html2canvas
// quebra em CSS moderno que ele nao parseia (color-mix do tema,
// v1.1.63): a captura falhava sempre no APK com o toast generico.
// O plugin local Screenshot (android/.../ScreenshotPlugin.java) captura
// a janela de verdade com PixelCopy e devolve JPEG em base64 ja
// reduzido, para caber no documento do Firestore.

import { Capacitor, registerPlugin } from '@capacitor/core';

export interface ScreenshotPlugin {
    capture(): Promise<{ base64: string }>;
}

const Screenshot = registerPlugin<ScreenshotPlugin>('Screenshot');

export interface NativeScreenshotDeps {
    isNative: boolean;
    platform: string;
    capture: () => Promise<{ base64: string }>;
}

/** Decisao pura: so tenta o plugin no Android nativo; valida o retorno. */
export async function captureNativeScreenshot(
    deps: NativeScreenshotDeps,
): Promise<string | null> {
    if (!deps.isNative || deps.platform !== 'android') return null;
    try {
        const { base64 } = await deps.capture();
        if (!base64 || typeof base64 !== 'string') return null;
        return `data:image/jpeg;base64,${base64}`;
    } catch {
        return null;
    }
}

export function captureScreenshotNative(): Promise<string | null> {
    return captureNativeScreenshot({
        isNative: Capacitor.isNativePlatform(),
        platform: Capacitor.getPlatform(),
        capture: () => Screenshot.capture(),
    });
}
