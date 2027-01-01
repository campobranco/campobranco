"use client";

import React from 'react';
import { createPortal } from 'react-dom';
import { Map as MapIcon, ChevronRight } from 'lucide-react';
import { sanitizeUrl } from '@/lib/validation';
import { openExternalUrl } from '@/lib/open-external-url';
import { resolveNavigationLinks } from '@/lib/map-links';
import { useTranslation } from '@/app/context/I18nContext';

/* 
 * Componente modal para seleção de aplicativo de mapa (Waze ou Google Maps)
 * Usado tanto na visualização administrativa quanto na compartilhada.
 */

interface MapAppSelectModalProps {
    isOpen: boolean;
    onClose: () => void;
    address: {
        street?: string;
        number?: string;
        lat?: number | string | null;
        lng?: number | string | null;
        cityName?: string | null;
        googleMapsLink?: string;
        wazeLink?: string;
    };
}

function cleanOptionalLink(link?: string | null): string {
    const trimmed = (link || '').trim();
    return trimmed === 'undefined' ? '' : trimmed;
}

export default function MapAppSelectModal({ isOpen, onClose, address }: MapAppSelectModalProps) {
    const { t } = useTranslation();
    if (!isOpen || typeof document === 'undefined') return null;

    const fullAddress = [address.street, address.number].filter(Boolean).join(', ');
    const { googleMapsLink: googleLink, wazeLink } = resolveNavigationLinks({
        googleMapsLink: cleanOptionalLink(address.googleMapsLink),
        wazeLink: cleanOptionalLink(address.wazeLink),
        lat: address.lat,
        lng: address.lng,
        address: fullAddress,
        cityName: address.cityName,
    });

    return createPortal(
        <div
            className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                className="bg-white dark:bg-slate-900 rounded-xl p-6 w-full max-w-sm shadow-2xl animate-in zoom-in-95 duration-200 border border-transparent dark:border-slate-800"
                onClick={e => e.stopPropagation()}
            >
                <div className="mb-6 text-center pt-2">
                    <div className="w-14 h-14 bg-primary-50 dark:bg-primary-900/20 text-primary rounded-full flex items-center justify-center mx-auto mb-4 border border-primary-100 dark:border-primary-800/50">
                        <MapIcon className="w-7 h-7" />
                    </div>
                    <h3 className="text-xl font-black text-main tracking-tight">{t('mapAppModal.title')}</h3>
                    <p className="text-sm text-muted mt-2 font-medium">{t('mapAppModal.subtitle')}</p>
                </div>

                <div className="flex flex-col gap-3 mb-4">
                    {/* Botão Google Maps */}
                    <button
                        onClick={() => {
                            if (googleLink) { const safe = sanitizeUrl(googleLink); if (safe) void openExternalUrl(safe); }
                            onClose();
                        }}
                        disabled={!googleLink}
                        className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl transition-all shadow-sm group active:scale-[0.98] border-2 ${googleLink
                                ? 'bg-gray-50 hover:bg-gray-100 dark:bg-slate-800 dark:hover:bg-slate-700 border-gray-100 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-500'
                                : 'bg-gray-50 dark:bg-gray-800 border-gray-100 dark:border-gray-700 opacity-50 cursor-not-allowed'
                            }`}
                    >
                        <div className="flex items-center gap-3">
                            <img src="/icons/google-maps.svg" alt="Google Maps" className="w-10 h-10 rounded-xl group-hover:scale-105 transition-transform object-cover" />
                            <span className="font-extrabold text-main text-sm">Google Maps</span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted/60" />
                    </button>

                    {/* Botão Waze */}
                    <button
                        onClick={() => {
                            if (wazeLink) { const safe = sanitizeUrl(wazeLink); if (safe) void openExternalUrl(safe); }
                            onClose();
                        }}
                        disabled={!wazeLink}
                        className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl transition-all shadow-sm group active:scale-[0.98] border-2 ${wazeLink
                                ? 'bg-gray-50 hover:bg-gray-100 dark:bg-slate-800 dark:hover:bg-slate-700 border-gray-100 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-500'
                                : 'bg-gray-50 dark:bg-gray-800 border-gray-100 dark:border-gray-700 opacity-50 cursor-not-allowed'
                            }`}
                    >
                        <div className="flex items-center gap-3">
                            <img src="/icons/waze.svg" alt="Waze" className="w-10 h-10 rounded-xl group-hover:scale-105 transition-transform object-cover" />
                            <span className="font-extrabold text-main text-sm">Waze</span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted/60" />
                    </button>
                </div>

                <button
                    onClick={onClose}
                    className="w-full bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-500 dark:text-gray-400 font-bold py-3.5 rounded-xl transition-colors text-sm"
                >
                    {t('mapAppModal.cancel')}
                </button>
            </div>
        </div>,
        document.body
    );
}
