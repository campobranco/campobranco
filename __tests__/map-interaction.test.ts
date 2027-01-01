import {
    isLongPressGesture,
    shouldRunMapSearch,
    resolveMapLongPressAction,
    getLeafletTouchOptions,
    MAP_LONG_PRESS_MS,
    MAP_SEARCH_DEBOUNCE_MS,
} from '@/lib/map-interaction';

describe('isLongPressGesture (issue #24)', () => {
    it('aceita toque parado pelo tempo mínimo, um dedo', () => {
        expect(isLongPressGesture({ durationMs: MAP_LONG_PRESS_MS, movePx: 0, pointerCount: 1 })).toBe(true);
        expect(isLongPressGesture({ durationMs: 900, movePx: 12, pointerCount: 1 })).toBe(true);
    });
    it('recusa toque curto, arrasto (pan/scroll) e pinça (dois dedos)', () => {
        expect(isLongPressGesture({ durationMs: 200, movePx: 0, pointerCount: 1 })).toBe(false);
        expect(isLongPressGesture({ durationMs: 900, movePx: 40, pointerCount: 1 })).toBe(false);
        expect(isLongPressGesture({ durationMs: 900, movePx: 0, pointerCount: 2 })).toBe(false);
    });
});

describe('shouldRunMapSearch', () => {
    it('exige 3+ caracteres úteis (respeito ao Nominatim)', () => {
        expect(shouldRunMapSearch('Rua')).toBe(true);
        expect(shouldRunMapSearch('  ab ')).toBe(false);
        expect(shouldRunMapSearch('')).toBe(false);
    });
    it('debounce é de 600ms', () => {
        expect(MAP_SEARCH_DEBOUNCE_MS).toBe(600);
    });
});

describe('resolveMapLongPressAction (matriz de permissões)', () => {
    it('quem pode criar os dois escolhe; quem pode um vai direto', () => {
        expect(resolveMapLongPressAction({ canCreateAddress: true, canCreateReferencePoint: true })).toBe('choose');
        expect(resolveMapLongPressAction({ canCreateAddress: true, canCreateReferencePoint: false })).toBe('address');
        expect(resolveMapLongPressAction({ canCreateAddress: false, canCreateReferencePoint: true })).toBe('reference');
    });
    it('quem não pode criar nada não tem ação', () => {
        expect(resolveMapLongPressAction({ canCreateAddress: false, canCreateReferencePoint: false })).toBeNull();
    });
});

describe('getLeafletTouchOptions', () => {
    it('destravado: dragging/touchZoom/doubleClickZoom ligados, tapTolerance p/ WebView', () => {
        const opts = getLeafletTouchOptions(true);
        expect(opts.dragging).toBe(true);
        expect(opts.touchZoom).toBe(true);
        expect(opts.doubleClickZoom).toBe(true);
        expect(opts.tapTolerance).toBe(15);
        expect(opts.inertia).toBe(true);
    });
    it('travado (cadeado): pan/zoom desligados de propósito', () => {
        const opts = getLeafletTouchOptions(false);
        expect(opts.dragging).toBe(false);
        expect(opts.touchZoom).toBe(false);
        expect(opts.scrollWheelZoom).toBe(false);
    });
});
