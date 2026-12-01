'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { useTranslation } from '@/app/context/I18nContext';

function isQuotaErrorValue(reason: unknown): boolean {
    if (!reason) return false;
    const text =
        typeof reason === 'string'
            ? reason
            : reason instanceof Error
                ? `${reason.name} ${reason.message}`
                : typeof reason === 'object' && 'code' in reason
                    ? `${String((reason as { code?: unknown }).code)} ${String((reason as { message?: unknown }).message || '')}`
                    : String(reason);
    const lower = text.toLowerCase();
    return lower.includes('quota') || lower.includes('resource-exhausted');
}

export function notifyQuotaExceededIfNeeded(error: unknown) {
    if (typeof window !== 'undefined' && isQuotaErrorValue(error)) {
        window.dispatchEvent(new CustomEvent('campobranco:quota-exceeded'));
    }
}

export default function QuotaUnavailableBanner() {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const handleCustom = () => setVisible(true);
        const handleRejection = (event: PromiseRejectionEvent) => {
            if (isQuotaErrorValue(event.reason)) {
                setVisible(true);
            }
        };

        window.addEventListener('campobranco:quota-exceeded', handleCustom);
        window.addEventListener('unhandledrejection', handleRejection);
        return () => {
            window.removeEventListener('campobranco:quota-exceeded', handleCustom);
            window.removeEventListener('unhandledrejection', handleRejection);
        };
    }, []);

    if (!visible) return null;

    return (
        <div
            role="alert"
            className="fixed top-3 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-1.5rem)] max-w-lg rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/95 p-3.5 shadow-lg backdrop-blur-sm"
        >
            <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-sm text-red-800 dark:text-red-300">
                        {t('reports.quotaExceededTitle')}
                    </h3>
                    <p className="text-xs mt-1 text-red-700 dark:text-red-400 break-words">
                        {t('reports.quotaExceededDesc')}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => setVisible(false)}
                    aria-label="Fechar"
                    className="p-1 rounded-lg text-red-500 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}
