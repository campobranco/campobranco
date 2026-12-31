export interface MapTileConfig {
    url: string;
    attribution: string;
    maxZoom: number;
    maxNativeZoom: number;
    provider: 'carto' | 'osm';
}

export interface AttachBaseTileLayerOptions {
    crossOrigin?: boolean | 'anonymous' | 'use-credentials';
    includeAttribution?: boolean;
    errorThreshold?: number;
}

/**
 * Fallback tile layer (OpenStreetMap) used when no CARTO API key is configured
 * or when the primary tile provider fails repeatedly.
 */
export function getFallbackMapTileConfig(): MapTileConfig {
    return {
        url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        maxNativeZoom: 19,
        provider: 'osm',
    };
}

/**
 * Returns the Leaflet tile layer URL and options.
 * CARTO Voyager serves tiles up to zoom 18 (zoom 19 returns HTTP 403), so
 * maxNativeZoom is capped at 18 and Leaflet upscales cleanly to zoom 19.
 */
export function getMapTileConfig(): MapTileConfig {
    const apiKey = process.env.NEXT_PUBLIC_CARTO_API_KEY?.trim();

    if (apiKey) {
        return {
            url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(apiKey)}`,
            attribution:
                '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
            maxZoom: 19,
            maxNativeZoom: 18,
            provider: 'carto',
        };
    }

    return getFallbackMapTileConfig();
}

/**
 * Attaches the base tile layer to a Leaflet map with automatic fallback to OSM
 * after consecutive tile errors on the primary provider.
 */
export function attachBaseTileLayer(
    L: any,
    map: any,
    options: AttachBaseTileLayerOptions = {}
) {
    const primary = getMapTileConfig();
    const { includeAttribution = true, crossOrigin, errorThreshold = 3 } = options;

    const buildOptions = (config: MapTileConfig) => {
        const layerOptions: Record<string, any> = {
            maxZoom: config.maxZoom,
            maxNativeZoom: config.maxNativeZoom,
        };
        if (includeAttribution) {
            layerOptions.attribution = config.attribution;
        }
        if (crossOrigin !== undefined) {
            layerOptions.crossOrigin = crossOrigin;
        }
        return layerOptions;
    };

    const primaryLayer = L.tileLayer(primary.url, buildOptions(primary)).addTo(map);
    let activeLayer = primaryLayer;
    let switched = false;
    let consecutiveErrors = 0;

    if (primary.provider === 'carto') {
        primaryLayer.on('tileload', () => {
            consecutiveErrors = 0;
        });

        primaryLayer.on('tileerror', () => {
            if (switched) return;
            consecutiveErrors += 1;
            if (consecutiveErrors >= errorThreshold) {
                switched = true;
                try {
                    map.removeLayer(primaryLayer);
                } catch {
                    // Ignore if map was already torn down
                }
                const fallback = getFallbackMapTileConfig();
                activeLayer = L.tileLayer(fallback.url, buildOptions(fallback)).addTo(map);
            }
        });
    }

    return {
        getActiveLayer: () => activeLayer,
        isFallbackActive: () => switched,
    };
}
