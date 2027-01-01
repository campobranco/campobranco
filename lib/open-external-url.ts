// Executor de links externos (issue #14): aplica a decisão pura de
// `lib/external-url.ts`. Todo link para fora do app (Maps/Waze/rota,
// suporte, documento legal externo, GitHub, Firebase Console) passa por
// aqui em vez de `window.open`/`target="_blank"` soltos, que no WebView
// do APK sequestram a tela ou não abrem nada.
//
// - nativo (APK): `Browser.open` do @capacitor/browser (Custom Tab no
//   Android), com a tela do app preservada atrás;
// - web/PWA: `window.open(url, '_blank', 'noopener,noreferrer')`;
// - esquema de aplicativo (`mailto:`, `geo:`, `waze://`...): navegação
//   para a URL, que o Capacitor/sistema entrega ao app dono do esquema —
//   Custom Tab não abre esses esquemas;
// - link interno ou esquema rejeitado: nada abre aqui (retorna `false`),
//   a navegação interna continua sendo do app.

import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { resolveExternalUrl } from '@/lib/external-url';

/** Dependências injetáveis para teste; o padrão é o ambiente real. */
export interface OpenExternalUrlDeps {
    isNative: boolean;
    currentOrigin: string | null;
    browserOpen: (url: string) => Promise<void>;
    windowOpen: (url: string) => unknown;
    assignLocation: (url: string) => void;
}

function defaultDeps(): OpenExternalUrlDeps {
    return {
        isNative: Capacitor.isNativePlatform(),
        currentOrigin: typeof window !== 'undefined' ? window.location.origin : null,
        browserOpen: async (url) => {
            await Browser.open({ url });
        },
        windowOpen: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
        assignLocation: (url) => {
            window.location.href = url;
        },
    };
}

/**
 * Abre uma URL externa. Retorna `true` se algo foi aberto/entregue ao
 * sistema; `false` para link interno, URL rejeitada ou aba bloqueada —
 * sem fallback silencioso: a falha vai para o console.
 */
export async function openExternalUrl(
    rawUrl: string | null | undefined,
    deps: OpenExternalUrlDeps = defaultDeps(),
): Promise<boolean> {
    const { action, url } = resolveExternalUrl(rawUrl, deps);

    switch (action) {
        case 'browser':
            try {
                await deps.browserOpen(url);
                return true;
            } catch (err) {
                // Sem provedor de Custom Tab o Browser.open rejeita; navegar
                // para o host externo faz o Capacitor disparar o Intent de
                // visualização (navegador/app externo) em vez de sequestrar
                // a tela do app. Falha registrada, não escondida.
                console.error('Falha no Browser.open, entregando ao sistema:', err);
                deps.assignLocation(url);
                return true;
            }
        case 'window': {
            const opened = deps.windowOpen(url);
            if (!opened) {
                console.error('Aba externa bloqueada pelo navegador:', url);
                return false;
            }
            return true;
        }
        case 'app-scheme':
            deps.assignLocation(url);
            return true;
        case 'internal':
            return false;
        case 'reject':
            console.error('Link externo rejeitado (URL vazia ou esquema não permitido):', rawUrl);
            return false;
    }
}

interface ExternalLinkClickEvent {
    defaultPrevented: boolean;
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    preventDefault: () => void;
}

/**
 * Clique em `<a>` de link externo: mantém `href`/`target`/`rel` no HTML
 * (web sem JS, clique do meio e modificadores seguem o padrão do
 * navegador) e intercepta só o clique comum para abrir pelo helper —
 * no APK é isso que impede o `_blank` de sequestrar a tela.
 *
 * Link interno não é interceptado na web (o `_blank` abre aba nova como
 * antes); no nativo, se `onInternal` for passado, ele navega dentro do
 * app (ex.: documento legal a partir do consentimento, com o botão
 * voltar retornando) em vez de um `_blank` morto no WebView.
 */
export function handleExternalLinkClick(
    event: ExternalLinkClickEvent,
    rawUrl: string | null | undefined,
    onInternal?: (url: string) => void,
    deps: OpenExternalUrlDeps = defaultDeps(),
): void {
    if (
        event.defaultPrevented
        || event.button !== 0
        || event.metaKey
        || event.ctrlKey
        || event.shiftKey
        || event.altKey
    ) {
        return;
    }

    const { action, url } = resolveExternalUrl(rawUrl, deps);
    if (action === 'internal') {
        if (deps.isNative && onInternal) {
            event.preventDefault();
            onInternal(url);
        }
        return;
    }

    event.preventDefault();
    if (action === 'reject') {
        console.error('Link externo rejeitado (URL vazia ou esquema não permitido):', rawUrl);
        return;
    }
    void openExternalUrl(url, deps);
}
