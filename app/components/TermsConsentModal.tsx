"use client";

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShieldCheck, Loader2, LogOut } from 'lucide-react';
import { acceptTermsMutation } from '@/lib/contracts/mutations/authMutations';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import { toast } from 'sonner';

// Envolve o conteúdo: sem o aceite, a página nem é montada (não basta cobri-la com um modal).
export default function TermsConsentModal({ children }: { children: ReactNode }) {
    const { user, loading, termsAccepted, logout } = useAuth();
    const { t } = useTranslation();
    const pathname = usePathname();
    const [saving, setSaving] = useState(false);

    // /login e /legal* ficam sempre acessíveis, inclusive durante o carregamento
    if (pathname?.startsWith('/login') || pathname?.startsWith('/legal')) return <>{children}</>;

    // Enquanto não se sabe quem é o usuário ou se ele aceitou, a página não é montada
    if (loading || (user && termsAccepted === null)) {
        return (
            <div className="flex-1 flex items-center justify-center p-8" role="status" aria-busy="true">
                <Loader2 className="w-8 h-8 text-primary animate-spin" />
            </div>
        );
    }
    if (!user || termsAccepted) return <>{children}</>;

    const handleAccept = async () => {
        setSaving(true);
        try {
            const result = await acceptTermsMutation(user.uid);
            if (!result.success) throw new Error(result.message);
        } catch (err) {
            console.error('[TermsConsentModal] Erro ao salvar aceite:', err);
            toast.error(t('legalConsent.saveError'));
        } finally {
            setSaving(false);
        }
    };

    const handleLogout = async () => {
        try {
            await logout();
        } catch (err) {
            console.error('[TermsConsentModal] Erro ao sair:', err);
        } finally {
            window.location.href = '/login/';
        }
    };

    return (
        <div
            className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="terms-consent-title"
        >
            <div className="bg-surface border border-surface-border rounded-3xl w-full max-w-md p-6 md:p-8 shadow-2xl space-y-6 animate-in zoom-in-95 duration-200">
                <div className="w-14 h-14 rounded-2xl bg-primary-light/40 dark:bg-primary-dark/30 text-primary flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-7 h-7" />
                </div>

                <div className="text-center space-y-2">
                    <h2 id="terms-consent-title" className="text-xl font-black text-main tracking-tight">
                        {t('legalConsent.title')}
                    </h2>
                    <p className="text-sm text-muted leading-relaxed">
                        {t('legalConsent.description')}
                    </p>
                </div>

                <div className="bg-background border border-surface-border rounded-2xl p-4 text-center text-xs font-semibold text-muted">
                    <Link href="/legal/terms" className="text-primary hover:underline">
                        {t('legalConsent.termsLink')}
                    </Link>{' '}
                    {t('legalConsent.andText')}{' '}
                    <Link href="/legal/privacy" className="text-primary hover:underline">
                        {t('legalConsent.privacyLink')}
                    </Link>
                </div>

                <div className="space-y-3">
                    <button
                        type="button"
                        onClick={handleAccept}
                        disabled={saving}
                        className="w-full bg-primary hover:bg-primary-dark text-white font-bold py-3.5 rounded-2xl transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2 text-sm shadow-lg shadow-primary/20"
                    >
                        {saving ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {t('legalConsent.acceptingBtn')}
                            </>
                        ) : (
                            t('legalConsent.acceptBtn')
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={handleLogout}
                        disabled={saving}
                        className="w-full bg-surface hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 font-bold py-3 rounded-2xl border border-surface-border hover:border-red-200 dark:hover:border-red-900/50 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-wider"
                    >
                        <LogOut className="w-4 h-4" />
                        {t('legalConsent.logoutBtn')}
                    </button>
                </div>
            </div>
        </div>
    );
}
