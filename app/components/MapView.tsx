"use client";

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, MapPin, Search, ThumbsUp, ThumbsDown, Home, Navigation, Ban, Truck, Maximize2, Minimize2, Map as MapIcon, Lock, Unlock, Store, Hand, AlertTriangle, User, X, Calendar, GraduationCap } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sanitizeUrl } from '@/lib/validation';
import { attachBaseTileLayer } from '@/lib/map-tiles';
import { extractCoordsFromMapUrl } from '@/lib/map-links';
import MapAppSelectModal from './MapAppSelectModal';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { geocodeAddress, type GeocodeResult } from '@/lib/services/geocoding';
import {
    getLeafletTouchOptions,
    isLongPressGesture,
    shouldRunMapSearch,
    MAP_LONG_PRESS_MAX_MOVE_PX,
    MAP_LONG_PRESS_MS,
    MAP_SEARCH_DEBOUNCE_MS,
} from '@/lib/map-interaction';
import { useTranslation } from '@/app/context/I18nContext';

// Interface defined by user requirements (adapted to match existing usage patterns)
export interface MapItem {
    id: string;
    lat?: number;
    lng?: number;
    title: string;          // Nome principal do marcador (normalmente o endereço)
    subtitle?: string;      // Informação complementar exibida no marcador
    status?: 'LIVRE' | 'OCUPADO' | 'PENDENTE' | 'NAO_VISITAR' | 'MUDOU' | 'NAO_CONTATADO' | 'AGUARDANDO' | 'PARCIAL' | 'partial' | 'ESTUDANTE';
    number?: string;        // Número exibido no marcador (quando aplicável)
    residentName?: string;  // Nome do morador para exibição
    fullAddress?: string;   // Endereço completo para geocodificação
    googleMapsLink?: string; // Link opcional para extrair coordenadas
    wazeLink?: string;       // Link opcional do Waze
    gender?: 'HOMEM' | 'MULHER' | 'CASAL';
    variant?: 'default' | 'city' | 'numbered' | 'store' | 'existing' | 'selected';
    index?: number;         // Índice usado na variante numerada
    lastVisit?: string;     // Data formatada da última visita
    isDeaf?: boolean;
    isMinor?: boolean;
    isStudent?: boolean;
    isNeurodivergent?: boolean;
}

const STATUS_CONFIG = {
    'OCUPADO': { color: '#22c55e', icon: ThumbsUp, label: 'Contatado' },       // Green-500
    'LIVRE': { color: '#94a3b8', icon: Home, label: 'Aguardando' },            // Slate-400 (Gray/Default)
    'AGUARDANDO': { color: '#94a3b8', icon: Home, label: 'Aguardando' },       // Alias for explicit waiting
    'NAO_CONTATADO': { color: '#f97316', icon: Ban, label: 'Não Encontrado' }, // Orange-500
    'NAO_VISITAR': { color: '#ef4444', icon: Ban, label: 'Não Visitar' },      // Red-500
    'MUDOU': { color: '#3b82f6', icon: Truck, label: 'Mudou-se' },             // Blue-500
    'PENDENTE': { color: '#eab308', icon: MapPin, label: 'Pendente' },         // Yellow-500
    'partial': { color: '#eab308', icon: MapPin, label: 'Parcial' },           // Yellow-500
    'PARCIAL': { color: '#eab308', icon: MapPin, label: 'Parcial' },           // Yellow-500
    'ESTUDANTE': { color: '#0d9488', icon: GraduationCap, label: 'Estudante' } // Teal-600: calmo, sem alerta
};

export interface ReferencePointItem {
    id: string;
    lat: number;
    lng: number;
    title: string;
    observations?: string;
}

interface MapViewProps {
    items: MapItem[];
    center?: { lat: number; lng: number };
    zoom?: number;
    onGeocodeSuccess?: (id: string, lat: number, lng: number) => void;
    onMapClick?: (lat: number, lng: number) => void;
    onMarkerDragEnd?: (id: string, lat: number, lng: number) => void;
    onMarkerClick?: (item: MapItem) => void;
    showLegend?: boolean;
    disableGeocoding?: boolean;
    disableInteractionLock?: boolean;
    isTraditional?: boolean;
    showVisitStatusIcons?: boolean;
    referencePoints?: ReferencePointItem[];
    hideMapLinkIfEmpty?: boolean;
    /** Busca de endereços dentro do mapa (Nominatim/Photon via geocodeAddress). */
    enableAddressSearch?: boolean;
    searchCityName?: string;
    /**
     * Toque longo no mapa. Só passe para quem pode criar endereço/ponto:
     * sem o callback, o gesto não faz nada.
     */
    onMapLongPress?: (lat: number, lng: number) => void;
}

const defaultCenter = {
    lat: -23.550520, // São Paulo
    lng: -46.633308
};

// Helper to extract coords from GMap Link
const extractCoordsFromUrl = (url?: string): { lat: number, lng: number } | null => {
    if (!url) return null;
    try {
        // Pattern 1: /@lat,lng
        const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
        if (atMatch) return { lat: parseFloat(atMatch[1]), lng: parseFloat(atMatch[2]) };

        // Pattern 2: q=lat,lng
        const qMatch = url.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
        if (qMatch) return { lat: parseFloat(qMatch[1]), lng: parseFloat(qMatch[2]) };

        // Pattern 3: search/lat,lng
        const searchMatch = url.match(/search\/(-?\d+\.\d+),(-?\d+\.\d+)/);
        if (searchMatch) return { lat: parseFloat(searchMatch[1]), lng: parseFloat(searchMatch[2]) };

    } catch (e) {
        console.warn("Error parsing maps link", e);
    }
    return null;
};

export default function MapView({ items, center = defaultCenter, zoom = 15, onGeocodeSuccess, onMapClick, onMarkerDragEnd, onMarkerClick, showLegend = true, disableGeocoding = false, disableInteractionLock = false, isTraditional = true, showVisitStatusIcons = false, referencePoints = [], hideMapLinkIfEmpty = false, enableAddressSearch = false, searchCityName, onMapLongPress }: MapViewProps) {
    const { t } = useTranslation();
    const mapContainerRef = useRef<HTMLDivElement>(null);
    const mapInstanceRef = useRef<any>(null);
    const leafletRef = useRef<any>(null);
    const markersRef = useRef<any[]>([]); // Keep track of Leaflet markers
    const geocodeCache = useRef<Map<string, { lat: number; lng: number; timestamp?: number }>>(new Map());
    const onMapClickRef = useRef(onMapClick);
    const onGeocodeSuccessRef = useRef(onGeocodeSuccess);
    const onMarkerDragEndRef = useRef(onMarkerDragEnd);
    const onMarkerClickRef = useRef(onMarkerClick);
    const onMapLongPressRef = useRef(onMapLongPress);
    const suppressClickUntilRef = useRef(0);
    const searchPinRef = useRef<any>(null);
    const searchSeqRef = useRef(0);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<GeocodeResult[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [searchDone, setSearchDone] = useState(false);
    const prevCenterRef = useRef<{ lat: number; lng: number } | undefined>(undefined);
    const prevZoomRef = useRef<number | undefined>(undefined);
    const prevMarkerFingerprintRef = useRef<string>('');

    // Interaction State
    const [isInteractionEnabled, setIsInteractionEnabled] = useState(disableInteractionLock);
    const [showLockHint, setShowLockHint] = useState(false);
    const [isMapReady, setIsMapReady] = useState(false);
    const lockHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    type ActivePopupState =
        | {
              kind: 'item';
              item: MapItem;
              lat: number;
              lng: number;
              displayColor: string;
              statusLabel: string;
              hasNav: boolean;
          }
        | {
              kind: 'reference';
              point: ReferencePointItem;
              lat: number;
              lng: number;
              circleColor: string;
          };

    const [activePopup, setActivePopup] = useState<ActivePopupState | null>(null);

    // Sync Leaflet Handlers with Interaction State
    useEffect(() => {
        if (!mapInstanceRef.current) return;
        const map = mapInstanceRef.current;

        if (isInteractionEnabled) {
            map.dragging.enable();
            map.scrollWheelZoom.enable();
            map.doubleClickZoom.enable();
            if (map.touchZoom) map.touchZoom.enable();
        } else {
            map.dragging.disable();
            map.scrollWheelZoom.disable();
            map.doubleClickZoom.disable();
            if (map.touchZoom) map.touchZoom.disable();
        }
    }, [isInteractionEnabled, isMapReady]);

    // Update callback ref
    useEffect(() => {
        onMapClickRef.current = onMapClick;
        onGeocodeSuccessRef.current = onGeocodeSuccess;
        onMarkerDragEndRef.current = onMarkerDragEnd;
        onMarkerClickRef.current = onMarkerClick;
        onMapLongPressRef.current = onMapLongPress;
    }, [onMapClick, onGeocodeSuccess, onMarkerDragEnd, onMarkerClick, onMapLongPress]);

    const [isFullscreen, setIsFullscreen] = useState(false);
    const [navModalItem, setNavModalItem] = useState<MapItem | null>(null);

    // We maintain a local state of items that have *resolved* coordinates
    const [displayItems, setDisplayItems] = useState<MapItem[]>([]);
    useEffect(() => {
        // Load only items that already have coordinates (from DB or URL)
        const validItems = items.filter(item => {
            if (item.lat && item.lng) return true;

            // Still allow coordinate extraction from Google Maps or Waze links if provided
            const urlCoords =
                extractCoordsFromMapUrl(item.googleMapsLink) ||
                extractCoordsFromMapUrl(item.wazeLink) ||
                extractCoordsFromUrl(item.googleMapsLink);
            if (urlCoords) {
                item.lat = urlCoords.lat;
                item.lng = urlCoords.lng;
                return true;
            }

            return false;
        });

        setDisplayItems(validItems);
    }, [items]);

    // 2. MAP INITIALIZATION (Leaflet)
    useEffect(() => {
        let cancelled = false;
        let resizeObserver: ResizeObserver | null = null;
        let rafId: number | null = null;
        let initTimer1: ReturnType<typeof setTimeout> | null = null;
        let initTimer2: ReturnType<typeof setTimeout> | null = null;

        // Wait for Leaflet to load (Next.js SSR handling)
        const init = async () => {
            if (typeof window === 'undefined') return;

            try {
                const L = (await import('leaflet')).default;
                if (cancelled || !mapContainerRef.current || mapInstanceRef.current) return;

                leafletRef.current = L;

                // Fix Leaflet's default icon paths if needed (though we use divIcons mainly)
                delete (L.Icon.Default.prototype as any)._getIconUrl;
                L.Icon.Default.mergeOptions({
                    iconRetinaUrl: '/marker-icon-2x.png',
                    iconUrl: '/marker-icon.png',
                    shadowUrl: '/marker-shadow.png',
                });

                if (mapContainerRef.current && !mapInstanceRef.current) {
                    // Determine start center
                    const startLat = Number.isFinite(center.lat) ? center.lat : defaultCenter.lat;
                    const startLng = Number.isFinite(center.lng) ? center.lng : defaultCenter.lng;

                    const map = L.map(mapContainerRef.current, {
                        zoomControl: false,
                        ...getLeafletTouchOptions(disableInteractionLock),
                    }).setView([startLat, startLng], zoom);

                    attachBaseTileLayer(L, map);

                    L.control.zoom({ position: 'bottomright' }).addTo(map);

                    // Click Listener
                    map.on('click', (e: any) => {
                        // Clique que fecha um toque longo não é clique de seleção.
                        if (Date.now() < suppressClickUntilRef.current) return;
                        if (onMapClickRef.current) {
                            onMapClickRef.current(e.latlng.lat, e.latlng.lng);
                        }
                    });

                    // Location Found Listener (My Location)
                    map.on('locationfound', (e: any) => {
                        // Remove existing location marker if any
                        map.eachLayer((layer: any) => {
                            if (layer._isUserLocation) {
                                map.removeLayer(layer);
                            }
                        });

                        const radius = e.accuracy / 2;

                        // User Marker (Blue Dot)
                        const userMarker = L.circleMarker(e.latlng, {
                            radius: 8,
                            fillColor: '#16a34a',
                            color: '#fff',
                            weight: 2,
                            opacity: 1,
                            fillOpacity: 1
                        }).addTo(map);
                        (userMarker as any)._isUserLocation = true;

                        // Accuracy Circle
                        const accuracyCircle = L.circle(e.latlng, {
                            radius: radius,
                            color: '#16a34a',
                            fillColor: '#16a34a',
                            fillOpacity: 0.1,
                            weight: 1
                        }).addTo(map);
                        (accuracyCircle as any)._isUserLocation = true;
                    });

                    mapInstanceRef.current = map;
                    setIsMapReady(true);

                    // Guarantee tile coverage after async Leaflet import / flex layout stabilization
                    const safeInvalidate = () => {
                        if (!cancelled && mapInstanceRef.current === map) {
                            map.invalidateSize({ animate: false });
                        }
                    };
                    rafId = window.requestAnimationFrame(safeInvalidate);
                    initTimer1 = setTimeout(safeInvalidate, 150);
                    initTimer2 = setTimeout(safeInvalidate, 400);

                    if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
                        resizeObserver = new ResizeObserver((entries) => {
                            const rect = entries[0]?.contentRect;
                            if (rect && rect.width > 0 && rect.height > 0) {
                                safeInvalidate();
                            }
                        });
                        resizeObserver.observe(mapContainerRef.current);
                    }
                }
            } catch (error) {
                console.error("Failed to load Leaflet:", error);
            }
        };

        init();

        return () => {
            cancelled = true;
            if (resizeObserver) {
                resizeObserver.disconnect();
                resizeObserver = null;
            }
            if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
            }
            if (initTimer1) {
                clearTimeout(initTimer1);
            }
            if (initTimer2) {
                clearTimeout(initTimer2);
            }
            if (lockHintTimeoutRef.current) {
                clearTimeout(lockHintTimeoutRef.current);
            }
            if (mapInstanceRef.current) {
                mapInstanceRef.current.remove();
                mapInstanceRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 2.2. DYNAMIC CENTER & ZOOM SYNC
    useEffect(() => {
        if (!isMapReady || !mapInstanceRef.current || !center) return;
        if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return;

        const map = mapInstanceRef.current;
        
        // Verifica se houve mudança real na PROP center ou zoom desde o último render
        const centerChanged = !prevCenterRef.current || 
                              prevCenterRef.current.lat !== center.lat || 
                              prevCenterRef.current.lng !== center.lng;
        const zoomChanged = prevZoomRef.current !== zoom;

        if (centerChanged || zoomChanged) {
            // Só sobrescreve a visão para center se não houver marcadores principais com fitBounds ativo
            const hasValidMarkers = displayItems.some(i => i.lat && i.lng && i.variant !== 'existing');
            if (!hasValidMarkers) {
                map.setView([center.lat, center.lng], zoom);
            }
            prevCenterRef.current = center;
            prevZoomRef.current = zoom;
        }
    }, [center, zoom, isMapReady, displayItems]);

    // 3. MARKER RENDERING & UPDATES
    useEffect(() => {
        if (!isMapReady || !mapInstanceRef.current) return;

        const L = leafletRef.current || (window as any).L;
        if (!L) return;
        const map = mapInstanceRef.current;

        // Clear existing markers to prevent duplicates during incremental updates
        markersRef.current.forEach(m => m.remove());
        markersRef.current = [];

        const bounds = L.latLngBounds([]);
        let hasValidMarkers = false;

        displayItems.forEach(item => {
            // Sem Number(): lat/lng nulos virariam 0 e o marcador iria para 0,0
            const itemLat = item.lat;
            const itemLng = item.lng;
            if (!itemLat || !itemLng || !Number.isFinite(itemLat) || !Number.isFinite(itemLng)) return; // Skip if still waiting for geocode

            if (item.variant !== 'existing') {
                hasValidMarkers = true;
                bounds.extend([itemLat, itemLng]);
            }

            // Determine Style based on Status
            const statusKey = (item.status || 'LIVRE') as keyof typeof STATUS_CONFIG;
            const config = STATUS_CONFIG[statusKey] || STATUS_CONFIG['LIVRE'];
            const color = config.color;

            // Custom labels and colors for public witnessing (store variant)
            let statusLabel = config.label;
            let displayColor = color;
            if (item.variant === 'store') {
                if (statusKey === 'OCUPADO') {
                    statusLabel = 'Ocupado';
                    displayColor = '#ef4444'; // Vermelho se ocupado
                } else if (statusKey === 'LIVRE' || statusKey === 'AGUARDANDO') {
                    statusLabel = 'Disponível';
                    displayColor = '#22c55e'; // Verde se disponível
                }
            }

            // Determine content inside the circle
            // City: MapIcon. Address: item.number/index
            const isCity = item.variant === 'city';
            const isStore = item.variant === 'store';
            const isExisting = item.variant === 'existing';
            const isSelected = item.variant === 'selected';
            const isDoNotVisit = statusKey === 'NAO_VISITAR';
            const genderNormalized = item.gender ? item.gender.toUpperCase() : undefined;
            const isGenderWaitingPin =
                showVisitStatusIcons &&
                !isTraditional &&
                !isSelected &&
                !isExisting &&
                !isCity &&
                !isStore &&
                !isDoNotVisit &&
                (statusKey === 'AGUARDANDO' || statusKey === 'LIVRE') &&
                (genderNormalized === 'HOMEM' || genderNormalized === 'MULHER' || genderNormalized === 'CASAL');

            const innerContent = isSelected ? (
                <MapPin size={20} strokeWidth={2.5} />
            ) : isExisting ? (
                <span className="text-[10px] font-bold leading-none tracking-tighter">
                    {item.index ?? item.number ?? ''}
                </span>
            ) : isDoNotVisit ? (
                <Hand size={18} strokeWidth={2.5} />
            ) : statusKey === 'ESTUDANTE' ? (
                <GraduationCap size={18} strokeWidth={2.5} />
            ) : isCity ? (
                <MapIcon size={18} strokeWidth={2.5} />
            ) : isStore ? (
                <Store size={18} strokeWidth={2.5} />
            ) : showVisitStatusIcons && statusKey === 'OCUPADO' ? (
                <ThumbsUp size={17} strokeWidth={2.5} />
            ) : showVisitStatusIcons && statusKey === 'NAO_CONTATADO' ? (
                <ThumbsDown size={17} strokeWidth={2.5} />
            ) : showVisitStatusIcons && statusKey === 'MUDOU' ? (
                <Home size={17} strokeWidth={2.5} />
            ) : showVisitStatusIcons && (statusKey === 'PARCIAL' || statusKey === 'partial') ? (
                <AlertTriangle size={17} strokeWidth={2.5} />
            ) : isGenderWaitingPin ? (
                genderNormalized === 'CASAL' ? (
                    <div className="flex -space-x-1.5 justify-center items-center">
                        <User size={14} className="fill-current shrink-0" strokeWidth={2.2} />
                        <User size={14} className="fill-current shrink-0" strokeWidth={2.2} />
                    </div>
                ) : (
                    <User size={17} className="fill-current shrink-0" strokeWidth={2.2} />
                )
            ) : (
                <span className="text-xs font-bold leading-none tracking-tighter">
                    {item.index ?? item.number ?? ''}
                </span>
            );

            // Determina a cor de fundo e borda baseada no status
            let circleColor = isSelected ? '#2563eb' : isExisting ? '#64748b' : isCity ? '#3b82f6' : displayColor;
            let iconTextColor = '#ffffff';
            if (isGenderWaitingPin) {
                if (genderNormalized === 'HOMEM') {
                    circleColor = '#dbeafe';
                    iconTextColor = '#2563eb';
                } else if (genderNormalized === 'MULHER') {
                    circleColor = '#fce7f3';
                    iconTextColor = '#db2777';
                } else if (genderNormalized === 'CASAL') {
                    circleColor = '#f3e8ff';
                    iconTextColor = '#9333ea';
                }
            }
            const borderColor = '#ffffff';

            // Label Content
            let labelText = '';
            if (isCity) {
                labelText = item.title;
            }

            // Custom HTML Marker Construction
            // Circle with Number/Icon inside + Label Below
            const iconHtml = renderToStaticMarkup(
                <div className={`relative flex flex-col items-center justify-center transform transition-all duration-300 hover:scale-110 hover:z-50 cursor-pointer group ${isDoNotVisit ? 'opacity-50' : isExisting ? 'opacity-80' : 'opacity-100'}`} style={{ width: 'auto', minWidth: isExisting ? '28px' : '40px', height: 'auto' }}>

                    {/* Main Circle */}
                    <div
                        className={`${isExisting ? 'min-w-7 h-7 px-1 border-2 shadow-sm' : isSelected ? 'w-10 h-10 border-[3px] shadow-lg' : 'w-9 h-9 border-[3px] shadow-md'} rounded-full flex items-center justify-center mb-1 transition-colors`}
                        style={{ backgroundColor: circleColor, borderColor: borderColor, color: iconTextColor }}
                    >
                        {innerContent}
                    </div>

                    {/* Label/Chip Below (Only if has text) */}
                    {labelText && (
                        <div
                            className="px-2 py-0.5 bg-white/95 backdrop-blur-sm border border-gray-200 rounded-lg shadow-sm z-30 max-w-[120px]"
                        >
                            <span className="text-[10px] font-bold whitespace-nowrap leading-none block text-gray-800 truncate text-center">
                                {labelText}
                            </span>
                        </div>
                    )}

                    {/* Hover Tooltip (Full Info) - Optional, mainly for desktop */}
                    <div className="absolute bottom-full mb-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/80 text-white text-[10px] px-2 py-1 rounded whitespace-nowrap pointer-events-none z-40">
                        {item.title}
                    </div>
                </div>
            );

            const displayIcon = L.divIcon({
                html: iconHtml,
                className: 'custom-map-marker', // Clean class, no default styles
                iconSize: [40, 60],
                iconAnchor: [20, 20], // Anchor at center of circle roughly
                popupAnchor: [0, -20]
            });

            // Create Marker
            const marker = L.marker([itemLat, itemLng], {
                icon: displayIcon,
                draggable: !!onMarkerDragEnd,
                zIndexOffset: isSelected ? 1000 : isExisting ? -500 : isDoNotVisit ? -1000 : 0
            })
                .addTo(map)
                .on('dragend', function (event: any) {
                    const marker = event.target;
                    const position = marker.getLatLng();
                    if (onMarkerDragEndRef.current) {
                        onMarkerDragEndRef.current(item.id, position.lat, position.lng);
                    }
                })
                .on('click', (e: any) => {
                    L.DomEvent.stopPropagation(e);
                    if (isDoNotVisit) {
                        const el = e.target.getElement();
                        if (el && el.firstChild) {
                            (el.firstChild as HTMLElement).classList.remove('opacity-50');
                            (el.firstChild as HTMLElement).classList.add('opacity-100');
                        }
                    }
                    if (onMarkerClickRef.current) {
                        onMarkerClickRef.current(item);
                    }
                    const sanitizedGoogleLink = item.googleMapsLink ? sanitizeUrl(item.googleMapsLink) : '';
                    const sanitizedWazeLink = item.wazeLink ? sanitizeUrl(item.wazeLink) : '';
                    const hasValidGoogle = Boolean(sanitizedGoogleLink && sanitizedGoogleLink.trim() !== '' && sanitizedGoogleLink !== 'undefined');
                    const hasValidWaze = Boolean(sanitizedWazeLink && sanitizedWazeLink.trim() !== '' && sanitizedWazeLink !== 'undefined');
                    const hasNav = Boolean(hasValidGoogle || hasValidWaze || (item.lat != null && item.lng != null) || item.title);
                    setActivePopup({
                        kind: 'item',
                        item,
                        lat: itemLat,
                        lng: itemLng,
                        displayColor,
                        statusLabel,
                        hasNav
                    });
                });

            markersRef.current.push(marker);
        });

        // 3.1. RENDER REFERENCE POINTS (Orange Markers)
        if (referencePoints && referencePoints.length > 0) {
            referencePoints.forEach(point => {
                if (!point.lat || !point.lng) return;

                // Não adicionamos point.lat e point.lng em bounds.extend para não afetar a centralização!
                const circleColor = '#f97316'; // Laranja-500
                const borderColor = '#ffffff';

                // Lógica de ícone personalizado
                const innerContent = (
                    <MapPin size={18} className="stroke-white fill-transparent" strokeWidth={2.5} />
                );

                const iconHtml = renderToStaticMarkup(
                    <div className="relative flex flex-col items-center justify-center transform transition-transform hover:scale-110 hover:z-50 cursor-pointer group" style={{ width: 'auto', minWidth: '40px', height: 'auto' }}>
                        {/* Main Circle */}
                        <div
                            className="w-9 h-9 rounded-full border-[3px] shadow-md flex items-center justify-center text-white mb-1 transition-colors"
                            style={{ backgroundColor: circleColor, borderColor: borderColor }}
                        >
                            {innerContent}
                        </div>

                        {/* Label/Chip Below */}
                        {point.title && (
                            <div
                                className="px-2 py-0.5 bg-white/95 backdrop-blur-sm border border-gray-200 rounded-lg shadow-sm z-30 max-w-[120px]"
                            >
                                <span className="text-[10px] font-bold whitespace-nowrap leading-none block text-gray-800 truncate text-center">
                                    {point.title}
                                </span>
                            </div>
                        )}

                        {/* Hover Tooltip (Full Info) */}
                        <div className="absolute bottom-full mb-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/80 text-white text-[10px] px-2 py-1 rounded whitespace-nowrap pointer-events-none z-40">
                            {point.title}
                        </div>
                    </div>
                );

                const displayIcon = L.divIcon({
                    html: iconHtml,
                    className: 'custom-map-marker',
                    iconSize: [40, 60],
                    iconAnchor: [20, 20],
                    popupAnchor: [0, -20]
                });

                // Create Marker
                const marker = L.marker([point.lat, point.lng], {
                    icon: displayIcon,
                    draggable: false
                })
                    .addTo(map)
                    .on('click', (e: any) => {
                        L.DomEvent.stopPropagation(e);
                        setActivePopup({
                            kind: 'reference',
                            point,
                            lat: point.lat,
                            lng: point.lng,
                            circleColor
                        });
                    });

                markersRef.current.push(marker);
            });
        }

        const currentFingerprint = displayItems
            .filter(item => item.variant !== 'existing')
            .map(item => `${item.id}:${item.lat}:${item.lng}`)
            .join('|');
        const fingerprintChanged = prevMarkerFingerprintRef.current !== currentFingerprint;

        if (hasValidMarkers && fingerprintChanged) {
            map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
            prevMarkerFingerprintRef.current = currentFingerprint;
        }

        return () => {
            markersRef.current.forEach(m => m.remove());
            markersRef.current = [];
        };

    }, [displayItems, isMapReady, onMarkerDragEnd, referencePoints, isTraditional, showVisitStatusIcons]);


    // Busca de endereços no mapa: debounce + geocodeAddress (Nominatim com
    // throttle de 1 req/s e fallback Photon, sem chave; attribution OSM nos tiles).
    useEffect(() => {
        if (!enableAddressSearch) return;
        if (!shouldRunMapSearch(searchQuery)) {
            setSearchResults([]);
            setSearchDone(false);
            setIsSearching(false);
            return;
        }
        const seq = ++searchSeqRef.current;
        const timer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const mapCenter = mapInstanceRef.current?.getCenter?.();
                const results = await geocodeAddress(searchQuery, {
                    limit: 5,
                    biasLat: mapCenter?.lat ?? center.lat,
                    biasLng: mapCenter?.lng ?? center.lng,
                    cityName: searchCityName,
                });
                if (searchSeqRef.current !== seq) return;
                setSearchResults(results);
                setSearchDone(true);
            } catch {
                if (searchSeqRef.current !== seq) return;
                setSearchResults([]);
                setSearchDone(true);
            } finally {
                if (searchSeqRef.current === seq) setIsSearching(false);
            }
        }, MAP_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
        // center é só viés inicial da busca; não redisparar ao mover o mapa.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchQuery, enableAddressSearch, searchCityName]);

    const handleSelectSearchResult = (result: GeocodeResult) => {
        const lat = parseFloat(result.lat);
        const lng = parseFloat(result.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        setSearchResults([]);
        setSearchDone(false);
        setSearchQuery(result.display_name);
        const map = mapInstanceRef.current;
        const L = leafletRef.current;
        if (!map || !L) return;
        if (searchPinRef.current) {
            searchPinRef.current.remove();
            searchPinRef.current = null;
        }
        searchPinRef.current = L.marker([lat, lng], {
            icon: L.divIcon({
                html: renderToStaticMarkup(
                    <div className="w-10 h-10 rounded-full border-[3px] border-white shadow-lg bg-blue-600 text-white flex items-center justify-center">
                        <MapPin size={20} strokeWidth={2.5} />
                    </div>
                ),
                className: 'custom-map-marker',
                iconSize: [40, 40],
                iconAnchor: [20, 20],
            }),
            zIndexOffset: 2000,
        }).addTo(map);
        map.flyTo([lat, lng], Math.max(map.getZoom?.() ?? zoom, 16));
    };

    const clearSearch = () => {
        searchSeqRef.current += 1;
        setSearchQuery('');
        setSearchResults([]);
        setSearchDone(false);
        if (searchPinRef.current) {
            searchPinRef.current.remove();
            searchPinRef.current = null;
        }
    };

    // Toque longo: só existe se o pai passar onMapLongPress (quem pode criar).
    const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout>; startX: number; startY: number; startedAt: number; pointerId: number } | null>(null);
    const cancelLongPress = () => {
        if (longPressRef.current) {
            clearTimeout(longPressRef.current.timer);
            longPressRef.current = null;
        }
    };
    const handlePointerDown = (e: React.PointerEvent) => {
        if (!onMapLongPressRef.current || e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('.leaflet-marker-icon, .custom-map-marker, .leaflet-control, button, a, input, [data-map-search]')) return;
        cancelLongPress();
        const { clientX, clientY, pointerId } = e;
        const timer = setTimeout(() => {
            const state = longPressRef.current;
            longPressRef.current = null;
            if (!state || !mapInstanceRef.current || !mapContainerRef.current) return;
            if (!isLongPressGesture({ durationMs: Date.now() - state.startedAt, movePx: 0, pointerCount: 1 })) return;
            const rect = mapContainerRef.current.getBoundingClientRect();
            const latlng = mapInstanceRef.current.containerPointToLatLng([clientX - rect.left, clientY - rect.top]);
            suppressClickUntilRef.current = Date.now() + 700;
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(10);
            onMapLongPressRef.current?.(latlng.lat, latlng.lng);
        }, MAP_LONG_PRESS_MS);
        longPressRef.current = { timer, startX: clientX, startY: clientY, startedAt: Date.now(), pointerId };
    };
    const handlePointerMove = (e: React.PointerEvent) => {
        const state = longPressRef.current;
        if (!state) return;
        const movePx = Math.hypot(e.clientX - state.startX, e.clientY - state.startY);
        if (movePx > MAP_LONG_PRESS_MAX_MOVE_PX) cancelLongPress();
    };

    // Fullscreen Toggle Logic
    const toggleFullscreen = () => {
        const container = mapContainerRef.current?.parentElement;
        if (!container) return;

        if (!document.fullscreenElement) {
            // Enter Fullscreen
            if (container.requestFullscreen) {
                container.requestFullscreen().catch((err: any) => {
                    console.warn("Fullscreen API failed:", err);
                    // Fallback to CSS only if API fails
                    setIsFullscreen(true);
                });
            } else {
                // Fallback for iOS/safari if requestFullscreen not present
                setIsFullscreen(true);
            }
        } else {
            // Exit Fullscreen
            if (document.exitFullscreen) {
                document.exitFullscreen();
            }
            setIsFullscreen(false);
        }
    };

    // Sync state with native fullscreen changes (e.g. ESC key)
    useEffect(() => {
        const handleChange = () => {
            setIsFullscreen(!!document.fullscreenElement);
        };
        document.addEventListener('fullscreenchange', handleChange);
        return () => document.removeEventListener('fullscreenchange', handleChange);
    }, []);

    // Handle Resize on Fullscreen Toggle or Interaction Toggle
    useEffect(() => {
        if (mapInstanceRef.current) {
            const map = mapInstanceRef.current;
            // Chamadas múltiplas para garantir que o mapa se ajuste após qualquer mudança de estado
            const timer1 = setTimeout(() => map.invalidateSize({ animate: false }), 100);
            const timer2 = setTimeout(() => map.invalidateSize({ animate: false }), 400);
            return () => {
                clearTimeout(timer1);
                clearTimeout(timer2);
            };
        }
    }, [isFullscreen, isInteractionEnabled, isMapReady]);



    return (
        <div className="flex flex-col w-full h-full">
        <div
            className={`w-full flex-1 min-h-0 relative isolate overflow-hidden rounded-lg shadow-sm border border-gray-100 ${isFullscreen ? 'fixed inset-0 z-[5000] rounded-none border-0 bg-white' : ''}`}
            style={isFullscreen ? { height: '100dvh', width: '100vw' } : {}}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={cancelLongPress}
            onPointerCancel={cancelLongPress}
            onPointerLeave={cancelLongPress}
            onContextMenu={(e) => { if (onMapLongPressRef.current) e.preventDefault(); }}
            onMouseDown={(e) => {
                if (isInteractionEnabled) return;
                const target = e.target as HTMLElement | null;
                if (target?.closest('.leaflet-marker-icon, .custom-map-marker, .custom-map-popup, .leaflet-popup, .leaflet-control, button, a')) {
                    return;
                }
                setShowLockHint(true);
                if (lockHintTimeoutRef.current) {
                    clearTimeout(lockHintTimeoutRef.current);
                }
                lockHintTimeoutRef.current = setTimeout(() => setShowLockHint(false), 2000);
            }}
        >
            {/* Map Container - Removed transitions and filters that break Leaflet */}
            <div ref={mapContainerRef} className="absolute inset-0 w-full h-full z-0" />

            {/* Interaction Lock Overlay Hint */}
            {showLockHint && !isInteractionEnabled && (
                <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 flex justify-center z-20 pointer-events-none px-6">
                    <div className="bg-black/80 backdrop-blur-md text-white text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in zoom-in-95 duration-300">
                        <Lock className="w-4 h-4 text-emerald-400" />
                        <span>Clique no cadeado para interagir com o mapa</span>
                    </div>
                </div>
            )}

            {/* NOTA: O bloqueio de pan/zoom é feito pelo Leaflet (dragging.disable, scrollWheelZoom.disable)
                 NÃO usamos overlay div aqui pois ele bloquearia cliques nos pinos/balões também.
                 O hint é mostrado via onMouseDown no container pai (abaixo). */}

            {!isMapReady && (
                <div className="absolute inset-0 flex items-center justify-center bg-gray-50 z-50">
                    <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
                </div>
            )}



            {/* Floating Legend (Bottom Center) - Enhanced Design */}
            {showLegend && isFullscreen && (
                <div className="absolute bottom-5 sm:bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-1rem)] bg-white/90 backdrop-blur-md px-2.5 sm:px-5 py-1.5 sm:py-3 rounded-lg shadow-xl shadow-gray-200/50 border border-gray-100 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 sm:gap-6 z-10 scale-90 sm:scale-95 transition-transform group-hover:scale-100 origin-bottom">
                    {isTraditional ? (
                        <>
                            <div className="flex flex-col items-center gap-1">
                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['OCUPADO'].color }} />
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.completed')}</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['partial'].color }} />
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.partial')}</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['AGUARDANDO'].color }} />
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.pending')}</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['NAO_VISITAR'].color }} />
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.doNotVisit')}</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['ESTUDANTE'].color }} />
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.student')}</span>
                            </div>
                        </>
                    ) : (
                        Object.entries(STATUS_CONFIG)
                            .filter(([key]) => key !== 'LIVRE' && key !== 'PENDENTE' && key !== 'partial' && key !== 'PARCIAL')
                            .map(([key, config]) => {
                                const legendKeyMap: Record<string, string> = {
                                    OCUPADO: 'mapLegend.contacted',
                                    AGUARDANDO: 'mapLegend.waiting',
                                    NAO_CONTATADO: 'mapLegend.notFound',
                                    NAO_VISITAR: 'mapLegend.doNotVisit',
                                    MUDOU: 'mapLegend.moved',
                                    ESTUDANTE: 'mapLegend.student'
                                };
                                return (
                                    <div key={key} className="flex flex-col items-center gap-1">
                                        <div
                                            className="w-3 h-3 rounded-full shadow-sm"
                                            style={{ backgroundColor: config.color }}
                                        />
                                        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{legendKeyMap[key] ? t(legendKeyMap[key]) : config.label}</span>
                                    </div>
                                );
                            })
                    )}
                    {/* Adding "Aguardando" manually for clarity if needed, or filter LIVRE differently */}
                </div>
            )}

            {/* Busca de endereços integrada ao mapa */}
            {enableAddressSearch && (
                <div data-map-search className="absolute top-[5.5rem] left-4 right-4 sm:top-4 sm:left-auto sm:right-4 sm:w-80 z-20">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500 pointer-events-none" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={t('mapSearch.placeholder')}
                            aria-label={t('mapSearch.placeholder')}
                            className="w-full bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-100 dark:border-gray-700 rounded-xl shadow-lg py-3 pl-10 pr-10 text-sm font-medium focus:ring-2 focus:ring-blue-500/30 focus:outline-none placeholder:text-gray-400 dark:placeholder:text-gray-500"
                        />
                        {isSearching ? (
                            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-gray-400" />
                        ) : searchQuery ? (
                            <button
                                type="button"
                                onClick={clearSearch}
                                aria-label={t('mapSearch.clear')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        ) : null}
                    </div>
                    {(searchResults.length > 0 || (searchDone && !isSearching)) && (
                        <div className="mt-2 bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-xl shadow-xl overflow-hidden">
                            {searchResults.length > 0 ? (
                                <ul className="max-h-56 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
                                    {searchResults.map((result, idx) => (
                                        <li key={`${result.lat}-${result.lon}-${idx}`}>
                                            <button
                                                type="button"
                                                onClick={() => handleSelectSearchResult(result)}
                                                className="w-full text-left px-3 py-2.5 text-xs font-medium text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-2"
                                            >
                                                <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                                <span className="truncate">{result.display_name}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="px-3 py-2.5 text-xs font-medium text-gray-500 dark:text-gray-400">{t('mapSearch.noResults')}</p>
                            )}
                            <p className="px-3 py-1.5 text-[10px] text-gray-400 dark:text-gray-500 border-t border-gray-100 dark:border-gray-700">{t('mapSearch.attribution')}</p>
                        </div>
                    )}
                    {onMapLongPress && (
                        <p className="mt-2 text-[11px] font-bold text-gray-600 dark:text-gray-300 bg-white/85 dark:bg-gray-800/85 backdrop-blur-sm rounded-lg px-2.5 py-1.5 shadow w-fit">
                            {t('mapSearch.longPressHint')}
                        </p>
                    )}
                </div>
            )}

            {/* Map Action Controls Bar */}
            <div className="absolute top-4 left-4 flex gap-2.5 z-20">
                {/* My Location Button */}
                <button
                    onClick={() => {
                        if (mapInstanceRef.current) {
                            mapInstanceRef.current.locate({ setView: true, maxZoom: 16 });
                        }
                    }}
                    type="button"
                    className="flex flex-col items-center justify-center bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 w-14 h-14 rounded-xl shadow-lg border border-gray-100 dark:border-gray-700 active:scale-95 transition-all"
                    title={t('mapControls.myLocationTitle')}
                >
                    <Navigation className="w-4 h-4 text-gray-700 dark:text-gray-200" />
                    <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mt-1">{t('mapControls.focus')}</span>
                </button>

                {/* Interaction Lock Button - Hide if lock is disabled by prop */}
                {!disableInteractionLock && (
                    <button
                        onClick={() => setIsInteractionEnabled(!isInteractionEnabled)}
                        type="button"
                        className={`flex flex-col items-center justify-center w-14 h-14 rounded-xl shadow-lg border active:scale-95 transition-all ${isInteractionEnabled
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-emerald-500/20'
                            : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-100 dark:border-gray-700 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20'
                            }`}
                        title={isInteractionEnabled ? t('mapControls.lockMapTitle') : t('mapControls.unlockMapTitle')}
                    >
                        {isInteractionEnabled ? (
                            <>
                                <Unlock className="w-4 h-4 fill-current text-white" />
                                <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-100 mt-1">{t('mapControls.lock')}</span>
                            </>
                        ) : (
                            <>
                                <Lock className="w-4 h-4 text-gray-700 dark:text-gray-200" />
                                <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mt-1">{t('mapControls.move')}</span>
                            </>
                        )}
                    </button>
                )}

                {/* Fullscreen Button */}
                <button
                    onClick={toggleFullscreen}
                    type="button"
                    className="flex flex-col items-center justify-center bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 w-14 h-14 rounded-xl shadow-lg border border-gray-100 dark:border-gray-700 active:scale-95 transition-all"
                    title={isFullscreen ? t('mapControls.exitFullscreenTitle') : t('mapControls.fullscreenTitle')}
                >
                    {isFullscreen ? (
                        <>
                            <Minimize2 className="w-4 h-4 text-gray-700 dark:text-gray-200" />
                            <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mt-1">{t('mapControls.exit')}</span>
                        </>
                    ) : (
                        <>
                            <Maximize2 className="w-4 h-4 text-gray-700 dark:text-gray-200" />
                            <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mt-1">{t('mapControls.expand')}</span>
                        </>
                    )}
                </button>
            </div>


            {/* Global Styles for Leaflet Overrides */}
            <style jsx global>{`
                .custom-map-marker {
                    background: transparent !important;
                    border: none !important;
                }
                .custom-popup-clean .leaflet-popup-content-wrapper {
                    border-radius: 16px;
                    box-shadow: 0 10px 40px -10px rgba(0,0,0,0.1);
                    padding: 0;
                    overflow: hidden;
                }
                .custom-popup-clean .leaflet-popup-content {
                    margin: 0;
                    padding: 16px;
                }
                .custom-popup-clean .leaflet-popup-tip {
                    background: white;
                }
                .custom-popup-clean a.leaflet-popup-close-button {
                    display: none;
                }
                /* Custom Scrollbar */
                .custom-scrollbar::-webkit-scrollbar {
                  width: 4px;
                }
                .custom-scrollbar::-webkit-scrollbar-track {
                  background: #f1f1f1;
                }
                .custom-scrollbar::-webkit-scrollbar-thumb {
                  background: #fab5b5;
                  border-radius: 4px;
                }
            `}</style>
            {typeof document !== 'undefined' && activePopup && createPortal(
                <div
                    className="fixed inset-0 z-[9500] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px] animate-in fade-in duration-150"
                    onClick={() => setActivePopup(null)}
                >
                    <div
                        className="custom-map-popup relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-gray-100 dark:border-slate-800 p-5 font-sans animate-in zoom-in-95 duration-150"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            onClick={() => setActivePopup(null)}
                            className="absolute top-2.5 right-2.5 p-1 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                            aria-label="Fechar"
                        >
                            <X className="w-4 h-4" />
                        </button>

                        {activePopup.kind === 'item' ? (
                            <>
                                <div className="border-l-4 pl-3 py-0.5 mb-3 pr-5" style={{ borderColor: activePopup.displayColor }}>
                                    <h3 className="font-black text-base text-gray-900 dark:text-white leading-tight break-words">
                                        {activePopup.item.title}
                                    </h3>
                                </div>

                                <div className="flex items-end justify-between gap-3">
                                    <div className="flex flex-col gap-1 min-w-0">
                                        {(activePopup.item.lastVisit || activePopup.statusLabel) && (
                                            <>
                                                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Status</span>
                                                {activePopup.statusLabel && (
                                                    <span
                                                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase w-fit"
                                                        style={{ backgroundColor: `${activePopup.displayColor}20`, color: activePopup.displayColor }}
                                                    >
                                                        {activePopup.statusLabel}
                                                    </span>
                                                )}
                                                {activePopup.item.lastVisit && (
                                                    <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 font-medium mt-0.5">
                                                        <Calendar className="w-3 h-3 shrink-0" />
                                                        <span>{String(activePopup.item.lastVisit)}</span>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </div>

                                    {activePopup.hasNav && (
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setNavModalItem(activePopup.item);
                                                setActivePopup(null);
                                            }}
                                            className="flex items-center gap-1.5 bg-[#16a34a] text-white px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wide hover:bg-[#15803d] transition-transform active:scale-95 shadow-sm shrink-0"
                                        >
                                            <Navigation className="w-3.5 h-3.5" />
                                            Ir
                                        </button>
                                    )}
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="border-l-4 pl-3 py-0.5 mb-2 pr-5" style={{ borderColor: activePopup.circleColor }}>
                                    <h3 className="font-black text-base text-gray-900 dark:text-white leading-tight break-words">
                                        {activePopup.point.title}
                                    </h3>
                                </div>
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[9px] font-bold uppercase mb-2 bg-orange-100 text-orange-700">
                                    Ponto de Referência
                                </span>
                                {activePopup.point.observations && (
                                    <div className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-slate-800 p-2.5 rounded-lg border border-gray-100 dark:border-slate-700">
                                        {activePopup.point.observations}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>,
                document.body
            )}

            <MapAppSelectModal
                isOpen={!!navModalItem}
                onClose={() => setNavModalItem(null)}
                address={
                    navModalItem
                        ? {
                              street: navModalItem.fullAddress || navModalItem.title,
                              number: navModalItem.number,
                              lat: navModalItem.lat,
                              lng: navModalItem.lng,
                              googleMapsLink: navModalItem.googleMapsLink,
                              wazeLink: navModalItem.wazeLink,
                          }
                        : {}
                }
            />
        </div>
        {showLegend && !isFullscreen && (
            <div className="mt-2 w-full bg-white dark:bg-slate-900 px-3 py-2 rounded-lg shadow-sm border border-gray-100 dark:border-slate-800 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
                {isTraditional ? (
                    <>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['OCUPADO'].color }} />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.completed')}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['partial'].color }} />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.partial')}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['AGUARDANDO'].color }} />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.pending')}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['NAO_VISITAR'].color }} />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.doNotVisit')}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: STATUS_CONFIG['ESTUDANTE'].color }} />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{t('mapLegend.student')}</span>
                        </div>
                    </>
                ) : (
                    Object.entries(STATUS_CONFIG)
                        .filter(([key]) => ['OCUPADO', 'AGUARDANDO', 'NAO_CONTATADO', 'NAO_VISITAR', 'MUDOU', 'ESTUDANTE'].includes(key))
                        .map(([key, config]) => {
                            const legendKeyMap: Record<string, string> = {
                                OCUPADO: 'mapLegend.contacted',
                                AGUARDANDO: 'mapLegend.waiting',
                                NAO_CONTATADO: 'mapLegend.notFound',
                                NAO_VISITAR: 'mapLegend.doNotVisit',
                                MUDOU: 'mapLegend.moved',
                                ESTUDANTE: 'mapLegend.student'
                            };
                            return (
                                <div key={key} className="flex items-center gap-1.5">
                                    <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: config.color }} />
                                    <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">{legendKeyMap[key] ? t(legendKeyMap[key]) : config.label}</span>
                                </div>
                            );
                        })
                )}
            </div>
        )}
        </div>
    );
}
