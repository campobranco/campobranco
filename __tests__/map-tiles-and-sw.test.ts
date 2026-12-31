import { readFileSync } from 'fs';
import { attachBaseTileLayer, getFallbackMapTileConfig, getMapTileConfig } from '@/lib/map-tiles';

const source = (path: string) => readFileSync(path, 'utf8');

function createMockLeaflet() {
    const layers: Array<{
        url: string;
        options: Record<string, any>;
        listeners: Record<string, Array<() => void>>;
        on: (event: string, fn: () => void) => any;
        addTo: (map: any) => any;
        emit: (event: string) => void;
    }> = [];

    const map = {
        removed: [] as any[],
        added: [] as any[],
        removeLayer: jest.fn((layer: any) => {
            map.removed.push(layer);
        }),
    };

    const L = {
        tileLayer: jest.fn((url: string, options: Record<string, any>) => {
            const listeners: Record<string, Array<() => void>> = {};
            const layer = {
                url,
                options,
                listeners,
                on(event: string, fn: () => void) {
                    if (!listeners[event]) listeners[event] = [];
                    listeners[event].push(fn);
                    return layer;
                },
                addTo(targetMap: any) {
                    targetMap.added.push(layer);
                    return layer;
                },
                emit(event: string) {
                    for (const fn of listeners[event] || []) fn();
                },
            };
            layers.push(layer);
            return layer;
        }),
    };

    return { L, map, layers };
}

describe('tiles do Leaflet, SW cache-busting e ciclo de vida do mapa', () => {
    const originalCartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY;

    afterEach(() => {
        if (originalCartoKey === undefined) {
            delete process.env.NEXT_PUBLIC_CARTO_API_KEY;
        } else {
            process.env.NEXT_PUBLIC_CARTO_API_KEY = originalCartoKey;
        }
    });

    it('usa CARTO com maxNativeZoom 18 e maxZoom 19 quando NEXT_PUBLIC_CARTO_API_KEY está definida', () => {
        process.env.NEXT_PUBLIC_CARTO_API_KEY = 'test-carto-key';
        const config = getMapTileConfig();
        expect(config.provider).toBe('carto');
        expect(config.url).toContain('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=test-carto-key');
        expect(config.maxZoom).toBe(19);
        expect(config.maxNativeZoom).toBe(18);
    });

    it('usa fallback OpenStreetMap quando NEXT_PUBLIC_CARTO_API_KEY está ausente', () => {
        delete process.env.NEXT_PUBLIC_CARTO_API_KEY;
        const config = getMapTileConfig();
        expect(config).toEqual(getFallbackMapTileConfig());
        expect(config.provider).toBe('osm');
        expect(config.url).toBe('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
        expect(config.maxZoom).toBe(19);
        expect(config.maxNativeZoom).toBe(19);
    });

    it('attachBaseTileLayer passa maxNativeZoom 18 e faz fallback único para OSM após 3 tileerror consecutivos', () => {
        process.env.NEXT_PUBLIC_CARTO_API_KEY = 'test-carto-key';
        const { L, map, layers } = createMockLeaflet();

        const handle = attachBaseTileLayer(L, map, { crossOrigin: 'anonymous', includeAttribution: false });
        expect(L.tileLayer).toHaveBeenCalledTimes(1);
        expect(layers[0].options).toEqual({
            maxZoom: 19,
            maxNativeZoom: 18,
            crossOrigin: 'anonymous',
        });
        expect(handle.isFallbackActive()).toBe(false);

        layers[0].emit('tileerror');
        layers[0].emit('tileerror');
        expect(handle.isFallbackActive()).toBe(false);

        layers[0].emit('tileerror');
        expect(handle.isFallbackActive()).toBe(true);
        expect(map.removeLayer).toHaveBeenCalledWith(layers[0]);
        expect(L.tileLayer).toHaveBeenCalledTimes(2);
        expect(layers[1].url).toBe('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
        expect(layers[1].options).toEqual({
            maxZoom: 19,
            maxNativeZoom: 19,
            crossOrigin: 'anonymous',
        });
        expect(handle.getActiveLayer()).toBe(layers[1]);

        // Erros adicionais não trocam de novo
        layers[0].emit('tileerror');
        expect(L.tileLayer).toHaveBeenCalledTimes(2);
    });

    it('attachBaseTileLayer não aciona fallback se tileload resetar erros isolados', () => {
        process.env.NEXT_PUBLIC_CARTO_API_KEY = 'test-carto-key';
        const { L, map, layers } = createMockLeaflet();

        const handle = attachBaseTileLayer(L, map);
        layers[0].emit('tileerror');
        layers[0].emit('tileerror');
        layers[0].emit('tileload');
        layers[0].emit('tileerror');
        layers[0].emit('tileerror');

        expect(handle.isFallbackActive()).toBe(false);
        expect(map.removeLayer).not.toHaveBeenCalled();
        expect(L.tileLayer).toHaveBeenCalledTimes(1);
    });

    it('firebase.json desabilita cache HTTP para /sw.js e /sw-kill.js e libera tile.openstreetmap.org na CSP', () => {
        const config = JSON.parse(source('firebase.json'));
        for (const entry of config.hosting) {
            const rootHeaders = entry.headers.find((h: any) => h.source === '**')?.headers || [];
            const csp: string = rootHeaders.find((h: any) => h.key === 'Content-Security-Policy')?.value || '';
            const imgSrc = csp.match(/img-src\s+([^;]+)/)?.[1] || '';
            const connectSrc = csp.match(/connect-src\s+([^;]+)/)?.[1] || '';
            expect(imgSrc).toContain('https://tile.openstreetmap.org');
            expect(connectSrc).toContain('https://tile.openstreetmap.org');

            for (const swPath of ['/sw.js', '/sw-kill.js']) {
                const swHeaders = entry.headers.find((h: any) => h.source === swPath)?.headers || [];
                const cacheControl = swHeaders.find((h: any) => h.key === 'Cache-Control')?.value || '';
                expect(cacheControl).toBe('no-cache, no-store, must-revalidate');
            }
        }
    });

    it('app/layout.tsx registra /sw.js com updateViaCache none e bloqueia corrida durante atualização de versão', () => {
        const layout = source('app/layout.tsx');
        expect(layout).toContain('window.__CB_VERSION_UPDATING = true');
        expect(layout).toContain('if (window.__CB_VERSION_UPDATING) return;');
        expect(layout).toContain("navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })");
    });

    it('MapView, AddressPinsMap e PointMap usam attachBaseTileLayer, invalidateSize e ResizeObserver', () => {
        for (const file of [
            'app/components/MapView.tsx',
            'app/map-card/page.tsx',
            'components/Witnessing/PointMap.tsx',
        ]) {
            const code = source(file);
            expect(code).toContain('attachBaseTileLayer');
            expect(code).toContain('invalidateSize({ animate: false })');
            expect(code).toContain('ResizeObserver');
        }
        expect(source('app/components/MapView.tsx')).toContain('className="absolute inset-0 w-full h-full z-0"');
    });

    it('workflows Android definem CAPACITOR_BUILD=true no build Next.js', () => {
        for (const workflow of [
            '.github/workflows/android-canary.yml',
            '.github/workflows/android-production.yml',
        ]) {
            expect(source(workflow)).toContain('CAPACITOR_BUILD: "true"');
        }
    });
});
