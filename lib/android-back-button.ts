// Lógica pura do botão voltar do Android (issue #16). Sem dependência de
// DOM/Capacitor/Next para ser testável; quem executa a ação é o componente
// cliente `app/components/AndroidBackButton.tsx`.

/**
 * Telas iniciais: voltar nelas minimiza o app em vez de navegar.
 * `/` só redireciona (replace) para `/dashboard` ou `/login`, e `/login`
 * é a tela inicial de quem ainda não entrou. A checagem tem precedência
 * sobre o histórico: o login faz `router.push` para o dashboard em alguns
 * fluxos, e voltar do dashboard para o login seria errado.
 */
export const ANDROID_BACK_HOME_PATHS = ['/', '/dashboard', '/login'] as const;

/** Para onde ir quando uma tela interna não tem histórico (deep link). */
export const ANDROID_BACK_FALLBACK_PATH = '/dashboard';

export type AndroidBackAction = 'back' | 'home' | 'minimize';

function normalizePathname(pathname: string | null | undefined): string | null {
    if (!pathname) return null;
    const trimmed = pathname.trim();
    if (!trimmed) return null;
    // Barra final não muda a tela (`/dashboard/` é o dashboard).
    return trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed;
}

export function isAndroidBackHomePath(pathname: string | null | undefined): boolean {
    const normalized = normalizePathname(pathname);
    return normalized !== null
        && (ANDROID_BACK_HOME_PATHS as readonly string[]).includes(normalized);
}

/**
 * Decide o que o botão voltar faz:
 * - tela inicial: minimiza (nunca fecha, nunca volta para o login);
 * - tela interna com histórico: volta uma tela (`router.back()`);
 * - tela interna sem histórico (aberta direto, ex.: link de cartão):
 *   vai para a tela inicial em vez de minimizar a partir de uma tela
 *   interna, que era justamente o comportamento reclamado na issue.
 *
 * `canGoBack` é o do evento `backButton` do Capacitor: falso quando a
 * pilha de histórico do WebView está na primeira entrada.
 */
export function resolveAndroidBackAction(input: {
    pathname: string | null | undefined;
    canGoBack: boolean;
}): AndroidBackAction {
    if (isAndroidBackHomePath(input.pathname)) return 'minimize';
    return input.canGoBack ? 'back' : 'home';
}
