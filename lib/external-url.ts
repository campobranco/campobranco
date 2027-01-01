// Lógica pura de abertura de links externos (issue #14). Sem dependência de
// DOM/Capacitor/Next para ser testável; quem executa é
// `lib/open-external-url.ts`.
//
// Por que não é só `target="_blank"`/`window.open` em todo lugar: no APK
// (WebView do Capacitor) `_blank` não tem aba para abrir — o link interno
// some ou sequestra a tela, e o externo depende da interceptação do
// WebView. A regra:
// - http(s) de outro host: nativo abre no navegador embutido do sistema
//   (`@capacitor/browser`, Custom Tab) e web abre aba nova com noopener;
// - esquema de aplicativo (`mailto:`, `geo:`, `waze://`...): Custom Tab
//   não sabe abrir isso, então navega para a URL e o sistema/Capacitor
//   entrega ao aplicativo dono do esquema (e-mail, Maps, Waze);
// - link interno (relativo ou mesmo host): não é externo, quem chamou
//   mantém a navegação do app — nunca vai para o navegador embutido;
// - esquema perigoso/desconhecido ou vazio: rejeitado, nada abre.

export type ExternalUrlAction =
    /** http(s) externo no nativo: `Browser.open` do @capacitor/browser. */
    | 'browser'
    /** http(s) externo na web: `window.open(url, '_blank', 'noopener,noreferrer')`. */
    | 'window'
    /** Esquema de aplicativo: navegar para a URL entrega ao app dono dele. */
    | 'app-scheme'
    /** Link do próprio app: navegação interna, não abrir fora. */
    | 'internal'
    /** URL vazia, `#`, ou esquema não permitido: não abrir nada. */
    | 'reject';

/**
 * Esquemas que pertencem a outro aplicativo. Lista fechada de propósito:
 * esquema fora dela (javascript:, data:, file:, intent:...) é rejeitado.
 * `geo:`/`waze://`/`maps://` são os que o app gera para rota;
 * `mailto:`/`tel:`/`sms:` são os de suporte/contato.
 */
export const EXTERNAL_APP_SCHEMES = [
    'mailto:',
    'tel:',
    'sms:',
    'geo:',
    'waze:',
    'maps:',
    'comgooglemaps:',
] as const;

export interface ResolveExternalUrlInput {
    /** `Capacitor.isNativePlatform()` — APK, não web/PWA. */
    isNative: boolean;
    /**
     * Origem atual (`window.location.origin`), para reconhecer link
     * absoluto do próprio app como interno. Sem ela, http(s) absoluto é
     * tratado como externo.
     */
    currentOrigin?: string | null;
}

export interface ResolvedExternalUrl {
    action: ExternalUrlAction;
    /** URL normalizada para abrir (vazia quando `reject`). */
    url: string;
}

const REJECTED: ResolvedExternalUrl = { action: 'reject', url: '' };

export function resolveExternalUrl(
    rawUrl: string | null | undefined,
    input: ResolveExternalUrlInput,
): ResolvedExternalUrl {
    const url = (rawUrl ?? '').trim();
    if (!url || url === '#') return REJECTED;

    // Relativo ao próprio app (`/legal/terms`, `legal/terms`, `?x=1`).
    // `//host/...` é protocol-relative: externo, tratado abaixo.
    if (!url.startsWith('//') && !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
        return { action: 'internal', url };
    }

    let parsed: URL;
    try {
        parsed = new URL(url.startsWith('//') ? `https:${url}` : url);
    } catch {
        return REJECTED;
    }

    if ((EXTERNAL_APP_SCHEMES as readonly string[]).includes(parsed.protocol)) {
        return { action: 'app-scheme', url };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return REJECTED;
    }

    if (input.currentOrigin && parsed.origin === input.currentOrigin) {
        return { action: 'internal', url: parsed.toString() };
    }

    return {
        action: input.isNative ? 'browser' : 'window',
        url: parsed.toString(),
    };
}
