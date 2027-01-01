// Lógica pura de interação do mapa (issue #24): toque longo, busca e opções
// de toque do Leaflet. Sem dependência de DOM/Leaflet para ser testável.

export const MAP_LONG_PRESS_MS = 550;
export const MAP_LONG_PRESS_MAX_MOVE_PX = 12;
export const MAP_SEARCH_DEBOUNCE_MS = 600;
export const MAP_SEARCH_MIN_CHARS = 3;

export interface LongPressGesture {
    durationMs: number;
    movePx: number;
    pointerCount: number;
}

/** Toque longo só vale parado, com um dedo e pelo tempo mínimo. */
export function isLongPressGesture({ durationMs, movePx, pointerCount }: LongPressGesture): boolean {
    return pointerCount === 1 && durationMs >= MAP_LONG_PRESS_MS && movePx <= MAP_LONG_PRESS_MAX_MOVE_PX;
}

export function shouldRunMapSearch(query: string): boolean {
    return query.trim().length >= MAP_SEARCH_MIN_CHARS;
}

export type MapLongPressAction = 'choose' | 'address' | 'reference' | null;

/**
 * O que o toque longo pode oferecer, conforme quem pode criar cada coisa.
 * Quem não pode criar nada recebe null: o mapa não registra ação nenhuma.
 */
export function resolveMapLongPressAction(flags: {
    canCreateAddress: boolean;
    canCreateReferencePoint: boolean;
}): MapLongPressAction {
    if (flags.canCreateAddress && flags.canCreateReferencePoint) return 'choose';
    if (flags.canCreateAddress) return 'address';
    if (flags.canCreateReferencePoint) return 'reference';
    return null;
}

/**
 * Opções de navegação por toque do Leaflet (WebView/Capacitor incluído).
 * Travado (cadeado) é desenho intencional: pan/zoom desligados até destravar.
 * `tap` não existe mais no Leaflet 1.9; o equivalente é `tapTolerance`.
 */
export function getLeafletTouchOptions(interactionEnabled: boolean) {
    return {
        dragging: interactionEnabled,
        touchZoom: interactionEnabled,
        doubleClickZoom: interactionEnabled,
        scrollWheelZoom: interactionEnabled,
        tapTolerance: 15,
        inertia: true,
        bounceAtZoomLimits: false,
        worldCopyJump: true,
    } as const;
}
