'use client';

import { Mail, ArrowLeft } from 'lucide-react';
import { handleExternalLinkClick } from '@/lib/open-external-url';
import Link from 'next/link';
import { useTranslation } from '@/app/context/I18nContext';

export default function RequestCongregationPage() {
    const { t } = useTranslation();
    const email = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "";

    return (
        <div className="min-h-screen bg-background flex items-center justify-center p-6 font-sans text-main">
            <div className="max-w-md w-full space-y-8 text-center">

                <div className="w-24 h-24 bg-blue-50 dark:bg-blue-950/30 rounded-full flex items-center justify-center mx-auto text-blue-500 shadow-sm border border-blue-100 dark:border-blue-900/30">
                    <Mail className="w-10 h-10" />
                </div>

                <div className="space-y-4">
                    <h1 className="text-2xl font-black text-main tracking-tight">{t('requestCongregation.title')}</h1>
                    <p className="text-muted font-medium text-sm leading-relaxed">
                        {t('requestCongregation.subtitle')}
                    </p>
                </div>

                <div className="bg-gray-50 dark:bg-slate-800/50 p-4 sm:p-6 rounded-3xl border border-gray-100 dark:border-slate-700/50 space-y-4">
                    <p className="text-sm text-muted">
                        {t('requestCongregation.instructions')}
                    </p>
                    <div className="bg-surface p-3 sm:p-4 rounded-xl border border-surface-border shadow-sm">
                        <p className="text-xs text-muted font-bold uppercase tracking-wider mb-1">{t('requestCongregation.contactEmailLabel')}</p>
                        <a href={`mailto:${email}`} onClick={(e) => handleExternalLinkClick(e, `mailto:${email}`)} title={email} className="block text-primary dark:text-blue-400 font-bold text-sm sm:text-lg hover:underline truncate">
                            {email}
                        </a>
                    </div>
                </div>

                <Link
                    href="/dashboard"
                    className="w-full bg-surface hover:bg-gray-100 dark:hover:bg-slate-800 text-main font-bold py-4 rounded-2xl border border-surface-border transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-wider"
                >
                    <ArrowLeft className="w-5 h-5" />
                    {t('requestCongregation.backBtn')}
                </Link>
            </div>
        </div>
    );
}
