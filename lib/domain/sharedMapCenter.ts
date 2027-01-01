// Centro do mapa do link compartilhado.
//
// O território guarda em `notes`/`description` a descrição do cartão
// (ex.: "Santa Paula / Vila Engracia"), não a cidade. Geocodificar isso
// falha e o mapa caía no centro fixo de São Paulo do MapView. As fontes
// válidas, em ordem, são: cidade gravada no snapshot do território
// (cityName/parentCity/cityUf/cityLat/cityLng, gravados na criação do
// link), coordenadas do próprio snapshot e cidade/coordenadas da
// congregação (leitura pública por ID). Sem nenhuma fonte, não há
// candidato: quem chama mostra estado vazio em vez de mapa errado.
//
// Endereço sem lat/lng continua sem marcador; nada aqui geocodifica
// endereço. Só o centro da cidade é resolvido por nome.

import { extractCoordsFromMapUrl, hasValidCoordinates } from '../map-links';

export interface SharedMapCenterCandidate {
    lat?: number | null;
    lng?: number | null;
    name?: string | null;
    uf?: string | null;
}

export interface SharedMapCenterInput {
    type?: string | null;
    mainData?: Record<string, any> | null;
    congregationCity?: string | null;
    congregationUf?: string | null;
    congregationLat?: number | null;
    congregationLng?: number | null;
}

function cleanName(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length >= 2 ? value.trim() : undefined;
}

function cleanUf(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeCandidate(candidate: SharedMapCenterCandidate): SharedMapCenterCandidate | null {
    const coords = hasValidCoordinates(candidate.lat, candidate.lng);
    const name = cleanName(candidate.name);
    if (!coords && !name) return null;
    return {
        ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
        ...(name ? { name } : {}),
        ...(name && cleanUf(candidate.uf) ? { uf: cleanUf(candidate.uf) } : {}),
    };
}

export function sharedMapCenterCandidates(input: SharedMapCenterInput): SharedMapCenterCandidate[] {
    const main = input.mainData || {};
    const congregation: SharedMapCenterCandidate = {
        lat: input.congregationLat,
        lng: input.congregationLng,
        name: input.congregationCity,
        uf: input.congregationUf,
    };

    const raw: SharedMapCenterCandidate[] =
        input.type === 'city'
            ? [
                  {
                      lat: main.lat,
                      lng: main.lng,
                      name: main.parentCity || main.name,
                      uf: main.uf,
                  },
                  { name: main.name, uf: main.uf },
                  congregation,
              ]
            : [
                  {
                      lat: main.cityLat,
                      lng: main.cityLng,
                      name: main.parentCity || main.cityName,
                      uf: main.cityUf,
                  },
                  { name: main.cityName, uf: main.cityUf },
                  { lat: main.lat, lng: main.lng },
                  congregation,
              ];

    const seen = new Set<string>();
    const candidates: SharedMapCenterCandidate[] = [];
    for (const candidate of raw) {
        const normalized = normalizeCandidate(candidate);
        if (!normalized) continue;
        const key = JSON.stringify(normalized);
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push(normalized);
    }
    return candidates;
}

export async function resolveSharedMapCenter(
    candidates: SharedMapCenterCandidate[],
    resolver: (candidate: SharedMapCenterCandidate) => Promise<{ lat: number; lng: number } | null>,
): Promise<{ lat: number; lng: number } | null> {
    for (const candidate of candidates) {
        try {
            const resolved = await resolver(candidate);
            const coords = resolved ? hasValidCoordinates(resolved.lat, resolved.lng) : null;
            if (coords) return coords;
        } catch {
            // Geocodificação fora do ar num candidato não pode derrubar a
            // tela nem virar centro errado: tenta a próxima fonte.
        }
    }
    return null;
}

export interface SharedMapMarkerSource {
    lat?: number | string | null;
    lng?: number | string | null;
    googleMapsLink?: string | null;
    wazeLink?: string | null;
}

/** Primeiro marcador já conhecido (coordenadas salvas ou do link), sem geocodificar. */
export function firstMarkerCenter(
    items: SharedMapMarkerSource[],
): { lat: number; lng: number } | null {
    for (const item of items) {
        const saved = hasValidCoordinates(item.lat, item.lng);
        if (saved) return saved;
        const fromLink =
            extractCoordsFromMapUrl(item.googleMapsLink) ||
            extractCoordsFromMapUrl(item.wazeLink);
        if (fromLink) return fromLink;
    }
    return null;
}

export function hasSharedMapContent(
    center: { lat: number; lng: number } | null,
    items: SharedMapMarkerSource[],
    referencePoints: { lat?: number | null; lng?: number | null }[],
): boolean {
    if (center) return true;
    if (firstMarkerCenter(items)) return true;
    return referencePoints.some((point) => hasValidCoordinates(point.lat, point.lng));
}
