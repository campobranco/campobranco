"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { auth } from '@/lib/firebase';
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword } from 'firebase/auth';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Mail, Lock, Loader2, Globe, ChevronDown } from 'lucide-react';
import LanguagePickerModal from '@/app/components/LanguagePickerModal';
import { LiquidGlassBackdrop } from '@/components/LiquidGlassBackdrop';
import { LOCALE_LABELS } from '@/lib/i18n';

import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { useAppIcon } from '@/app/context/AppIconContext';
import { useAuth } from '@/app/context/AuthContext';
import { logActivityMutation as logActivity } from '@/lib/contracts/mutations/auditMutations';
import { useTranslation } from '@/app/context/I18nContext';

export function formatGoogleSignInError(base: string, error: any): string {
    // O plugin nativo só preenche `code` para FirebaseAuthException;
    // GetCredentialException (Credential Manager) chega com code null e
    // o diagnóstico inteiro em `message` (ex.: "[28444] Developer
    // console is not set up correctly"). Mostrar só o code escondia a
    // causa no print do aparelho.
    const detail = error?.code || error?.message;
    return detail ? `${base} (${detail})` : base;
}

function isGoogleSignInCancellation(error: any): boolean {
    return (
        error?.code === 'auth/popup-closed-by-user' ||
        error?.code === 'auth/cancelled-popup-request' ||
        String(error?.code) === '12501' ||
        /cancel/i.test(String(error?.message || ''))
    );
}

export async function performGoogleSignIn(authInstance = auth) {
    if (Capacitor.isNativePlatform()) {
        // No APK nativo Android/iOS, autentica na camada nativa e sincroniza a credencial com o SDK Web.
        // Credential Manager é o caminho padrão do plugin, mas no aparelho
        // ele falhou mesmo com pacote, SHA-1 do APK e cliente OAuth web
        // conferindo com o google-services.json. Sem cancelamento do
        // usuário, tenta o fluxo GoogleSignIn legado uma vez; se ele
        // também falhar, o erro dele (com status) é o que sobe.
        let nativeRes;
        try {
            nativeRes = await FirebaseAuthentication.signInWithGoogle();
        } catch (error: any) {
            if (isGoogleSignInCancellation(error)) throw error;
            console.warn('Credential Manager falhou, tentando GoogleSignIn legado:', error);
            nativeRes = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false });
        }
        const idToken = nativeRes?.credential?.idToken;
        const accessToken = nativeRes?.credential?.accessToken;

        if (!idToken && !accessToken) {
            throw new Error('Credencial Google inválida: idToken/accessToken ausente no retorno nativo.');
        }

        const credential = GoogleAuthProvider.credential(idToken, accessToken);
        return await signInWithCredential(authInstance, credential);
    } else {
        const provider = new GoogleAuthProvider();
        provider.addScope('email');
        provider.addScope('profile');
        provider.setCustomParameters({ prompt: 'select_account' });

        // PWA instalado: popup vira aba/Custom Tab separada, perde o
        // opener e o sessionStorage do helper fica particionado
        // ("missing initial state"). Redirect na mesma janela, com
        // authDomain no mesmo domínio (lib/config.ts), funciona.
        const standalone =
            typeof window !== 'undefined' &&
            (window.matchMedia?.('(display-mode: standalone)').matches ||
                (window.navigator as any)?.standalone === true);
        if (standalone) {
            await signInWithRedirect(authInstance, provider);
            return null;
        }

        try {
            return await signInWithPopup(authInstance, provider);
        } catch (error: any) {
            // Popup bloqueado/sem suporte neste navegador: redirect
            // mesmo-domínio como fallback, em vez de falhar o login.
            if (
                error?.code === 'auth/popup-blocked' ||
                error?.code === 'auth/operation-not-supported-in-this-environment'
            ) {
                await signInWithRedirect(authInstance, provider);
                return null;
            }
            throw error;
        }
    }
}

export default function LoginClient() {
    const { t, locale, setLocale } = useTranslation();
    const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
    const languageButtonRef = useRef<HTMLButtonElement | null>(null);
    const loginCardRef = useRef<HTMLDivElement | null>(null);
    const { user, loading: authLoading } = useAuth();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [showEmailLogin, setShowEmailLogin] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const router = useRouter();
    const searchParams = useSearchParams();
    const { appIconSrc, isDevelopment } = useAppIcon();
    const getRedirectUrl = useCallback(() => {
        const redirectParam = searchParams.get('redirect') || searchParams.get('callbackUrl');
        if (!redirectParam) return '/dashboard';

        let decoded = redirectParam;
        try {
            decoded = decodeURIComponent(redirectParam);
        } catch (e) {
            console.warn('[LoginClient] Parâmetro redirect malformado ao decodificar URI:', e);
        }

        // Permite caminhos que começam com '/' mas não com '//' (que poderiam indicar protocolo oculto)
        const isRelative = /^\/[^\/].*$/.test(decoded);
        if (isRelative) return decoded;

        // Se for URL absoluta, garante que aponta para o mesmo origin
        if (typeof window !== 'undefined') {
            try {
                const parsed = new URL(decoded, window.location.origin);
                if (parsed.origin === window.location.origin) {
                    return parsed.pathname + parsed.search;
                }
            } catch (e) {
                console.warn('[LoginClient] URL de redirect inválida:', e);
            }
        }

        return '/dashboard';
    }, [searchParams]);

    useEffect(() => {
        if (!authLoading && user) {
            router.replace(getRedirectUrl());
        }
    }, [user, authLoading, router, getRedirectUrl]);

    // Volta do signInWithRedirect (PWA/fallback): finaliza o login e
    // mostra o erro na tela em vez de deixar o usuário sem resposta.
    useEffect(() => {
        // No APK o login Google é nativo (FirebaseAuthentication), sem
        // redirect web: consultar getRedirectResult aqui só pode
        // derrubar a tela para e-mail/senha com erro que não é do login.
        if (Capacitor.isNativePlatform()) return;
        getRedirectResult(auth).catch((error: any) => {
            console.error('Erro no retorno do login com Google:', error);
            setError(formatGoogleSignInError(t('login.googleError'), error));
            setShowEmailLogin(true);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (authLoading || user) {
        return (
            <div className="min-h-screen bg-primary dark:bg-background flex flex-col items-center justify-center p-6 font-sans">
                <div className="w-full max-w-sm bg-white dark:bg-surface rounded-2xl p-8 shadow-2xl flex flex-col items-center gap-4">
                    <Loader2 className="w-12 h-12 text-primary animate-spin" />
                    <p className="text-gray-500 dark:text-muted font-bold uppercase tracking-widest text-[10px]">{t('login.redirecting')}</p>
                </div>
            </div>
        );
    }

    const handleGoogleLogin = async () => {
        setLoading(true);
        setError('');

        try {
            const res = await performGoogleSignIn(auth);
            // Redirect disparado: a página está navegando para o Google.
            if (!res) return;

            logActivity({
                level: 'INFO',
                category: 'AUTH',
                action: 'USER_LOGIN',
                message: `USER_LOGIN: Login efetuado via Google por ${res?.user?.email || 'usuário'}`,
                user: res?.user?.email || undefined,
                userId: res?.user?.uid || undefined,
                details: `Método: Google OAuth | Origem: ${Capacitor.isNativePlatform() ? 'App Nativo' : 'Navegador Web'}`
            });

            router.push(getRedirectUrl());
        } catch (error: any) {
            console.error("Erro no login com Google:", error);
            if (!isGoogleSignInCancellation(error)) {
                setError(formatGoogleSignInError(t('login.googleError'), error));
                setShowEmailLogin(true);
            }
        } finally {
            setLoading(false);
        }
    };

    const handleEmailLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email || !password) {
            setError(t('login.fillAllFields'));
            return;
        }

        setLoading(true);
        setError('');

        try {
            const userCred = await signInWithEmailAndPassword(auth, email, password);
            
            logActivity({
                level: 'INFO',
                category: 'AUTH',
                action: 'USER_LOGIN',
                message: `USER_LOGIN: Login efetuado via E-mail por ${userCred.user?.email || email}`,
                user: userCred.user?.email || email,
                userId: userCred.user?.uid || undefined,
                details: `Método: E-mail/Senha`
            });

            router.push(getRedirectUrl());
        } catch (error: any) {
            console.error("Erro no login com e-mail:", error);
            switch (error.code) {
                case 'auth/invalid-email':
                    setError(t('login.invalidEmail'));
                    break;
                case 'auth/user-disabled':
                    setError(t('login.userDisabled'));
                    break;
                case 'auth/user-not-found':
                    setError(t('login.userNotFound'));
                    break;
                case 'auth/wrong-password':
                    setError(t('login.wrongPassword'));
                    break;
                case 'auth/invalid-credential':
                    setError(t('login.invalidCredential'));
                    break;
                default:
                    setError(t('login.genericEmailError'));
            }
            setLoading(false);
        }
    };


    return (
        <div className="min-h-[100dvh] bg-primary dark:bg-background flex flex-col items-center justify-center p-6 font-sans transition-colors duration-300 relative z-10">
            <button
                ref={languageButtonRef}
                type="button"
                onClick={() => setIsLanguageModalOpen(true)}
                aria-haspopup="dialog"
                aria-label={`${t('settings.language.label')}: ${LOCALE_LABELS[locale]}`}
                style={{
                    boxShadow: [
                        '0 12px 28px -4px rgba(0, 0, 0, 0.28)',
                        'inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.95)',
                        'inset 0 -1px 0 0 rgba(255, 255, 255, 0.45)',
                        isDevelopment ? 'inset 1.5px 0 2px 0 rgba(212, 212, 212, 0.5)' : 'inset 1.5px 0 2px 0 rgba(165, 243, 252, 0.5)',
                        isDevelopment ? 'inset -1.5px 0 2px 0 rgba(163, 163, 163, 0.45)' : 'inset -1.5px 0 2px 0 rgba(244, 180, 255, 0.45)',
                    ].join(', '),
                }}
                className="group absolute top-4 right-4 z-20 flex items-center gap-2 rounded-full bg-transparent px-3.5 py-2 text-white text-xs font-bold transition-all duration-200 hover:brightness-110 active:scale-95 max-w-[60vw] overflow-hidden"
            >
                <LiquidGlassBackdrop buttonRef={languageButtonRef} cardRef={loginCardRef} />
                {/* Espessura física e dispersão cromática prismática sutil nas quinas */}
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full"
                    style={{
                        padding: '1px',
                        background: isDevelopment
                            ? 'linear-gradient(125deg, rgba(255,255,255,0.9) 0%, rgba(212,212,212,0.55) 18%, rgba(255,255,255,0.18) 45%, rgba(255,255,255,0.12) 65%, rgba(163,163,163,0.5) 85%, rgba(255,255,255,0.85) 100%)'
                            : 'linear-gradient(125deg, rgba(255,255,255,0.9) 0%, rgba(125,211,252,0.55) 18%, rgba(255,255,255,0.18) 45%, rgba(255,255,255,0.12) 65%, rgba(240,171,252,0.5) 85%, rgba(255,255,255,0.85) 100%)',
                        WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        WebkitMaskComposite: 'xor',
                        maskComposite: 'exclude',
                    }}
                />
                {/* Reflexo especular fino no contorno superior */}
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-3 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/90 to-transparent opacity-90"
                />
                <Globe className="relative z-10 w-4 h-4 shrink-0" />
                <span className="relative z-10 truncate">{LOCALE_LABELS[locale]}</span>
                <ChevronDown className="relative z-10 w-3.5 h-3.5 shrink-0 opacity-95" />
            </button>
            <LanguagePickerModal
                isOpen={isLanguageModalOpen}
                onClose={() => setIsLanguageModalOpen(false)}
                onSelect={setLocale}
            />
            <div className="w-full max-w-sm">
                <div ref={loginCardRef} className="bg-white dark:bg-surface rounded-2xl p-8 shadow-2xl animate-in slide-in-from-bottom-12 fade-in duration-1000 border border-transparent dark:border-surface-border transition-colors">
                    <div className="text-center mb-8">
                        <div className="w-24 h-24 flex items-center justify-center mx-auto mb-2">
                            <img src={appIconSrc} alt="Campo Branco" width={96} height={96} className={`w-full h-full object-contain ${isDevelopment ? 'grayscale' : ''}`} />
                        </div>
                        <h1 className="text-2xl font-black text-gray-900 dark:text-white tracking-tighter mb-1">Campo Branco</h1>
                        <p className="text-primary dark:text-primary-light text-[10px] font-bold opacity-80 uppercase tracking-widest">{t('login.restrictedAccess')}</p>
                    </div>

                    {error && (
                        <div className="mb-6 p-4 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-300 text-xs font-bold rounded-2xl flex items-center gap-3 border border-red-100 dark:border-red-900/30 animate-in shake duration-500">
                            <AlertCircle className="w-5 h-5 shrink-0" />
                            <span className="break-words flex-1">{error}</span>
                        </div>
                    )}

                    {!showEmailLogin ? (
                        <div className="space-y-6">
                            <div className="text-center">
                                <p className="text-gray-500 dark:text-gray-300 text-sm font-medium">{t('login.chooseMethod')}</p>
                            </div>

                            <button
                                type="button"
                                onClick={handleGoogleLogin}
                                disabled={loading}
                                className="w-full bg-white dark:bg-gray-800 border-2 border-gray-100 dark:border-gray-700 text-gray-800 dark:text-white font-extrabold py-4 px-6 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700/80 hover:border-gray-200 dark:hover:border-gray-600 flex items-center justify-center gap-4 transition-all active:scale-95 disabled:opacity-70 shadow-sm"
                            >
                                <svg className={`w-6 h-6 ${isDevelopment ? 'grayscale' : ''}`} viewBox="0 0 24 24">
                                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                                </svg>
                                <span>{loading ? t('login.loading') : t('login.signInGoogle')}</span>
                            </button>

                            <div className="relative flex py-2 items-center">
                                <div className="flex-grow border-t border-gray-100 dark:border-gray-800"></div>
                                <span className="flex-shrink mx-4 text-gray-400 dark:text-gray-505 text-[10px] font-bold uppercase tracking-wider">{t('login.or')}</span>
                                <div className="flex-grow border-t border-gray-100 dark:border-gray-800"></div>
                            </div>

                            <button
                                type="button"
                                onClick={() => {
                                    setShowEmailLogin(true);
                                    setError('');
                                }}
                                className="w-full bg-transparent hover:bg-gray-50 dark:hover:bg-gray-800/50 text-gray-600 dark:text-gray-300 hover:text-primary dark:hover:text-primary-light font-bold py-3.5 px-6 rounded-xl border border-gray-100 dark:border-gray-800 transition-all flex items-center justify-center gap-2 text-xs"
                            >
                                <Mail className="w-4 h-4" />
                                {t('login.signInWithEmail')}
                            </button>
                        </div>
                    ) : (
                        <form onSubmit={handleEmailLogin} className="space-y-4 animate-in fade-in zoom-in-95 duration-200">
                            <div>
                                <label className="block text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2">{t('login.emailLabel')}</label>
                                <div className="relative">
                                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 w-4 h-4" />
                                    <input
                                        type="email"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        placeholder={t('login.emailPlaceholder')}
                                        className="w-full bg-gray-50 dark:bg-gray-800/80 border border-gray-100 dark:border-gray-700 text-gray-900 dark:text-white text-sm font-medium rounded-xl py-3.5 pl-11 pr-4 focus:ring-2 focus:ring-primary/20 focus:outline-none transition-all placeholder:text-gray-400 dark:placeholder:text-gray-500"
                                        required
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2">{t('login.passwordLabel')}</label>
                                <div className="relative">
                                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 w-4 h-4" />
                                    <input
                                        type="password"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        placeholder="••••••••"
                                        className="w-full bg-gray-50 dark:bg-gray-800/80 border border-gray-100 dark:border-gray-700 text-gray-900 dark:text-white text-sm font-medium rounded-xl py-3.5 pl-11 pr-4 focus:ring-2 focus:ring-primary/20 focus:outline-none transition-all placeholder:text-gray-400 dark:placeholder:text-gray-500"
                                        required
                                    />
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full bg-primary hover:bg-primary-dark text-white font-extrabold py-4 px-6 rounded-xl transition-all active:scale-95 disabled:opacity-70 shadow-md flex items-center justify-center gap-2 mt-6"
                            >
                                {loading ? t('login.loading') : t('login.signInBtn')}
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setShowEmailLogin(false);
                                    setError('');
                                }}
                                className="w-full text-center text-xs font-bold text-gray-400 dark:text-gray-550 hover:text-primary dark:hover:text-primary-light transition-colors py-2 mt-2"
                            >
                                {t('login.backToMainLogin')}
                            </button>
                        </form>
                    )}

                    <div className="mt-8 text-center border-t border-surface-border pt-6">
                        <p className="text-[10px] text-muted font-bold uppercase tracking-[0.2em]">{t('login.authorizedOnly')}</p>
                    </div>
                </div>
            </div>
        </div>
    );
}

