"use client";

import { useEffect } from 'react';
import { AlertCircle, RefreshCcw, Home, Bug as BugIcon } from 'lucide-react';
import Link from 'next/link';

export default function Error({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        // Opcionalmente logar o erro em um serviço externo
        console.error('Erro capturado pelo ErrorBoundary:', error);
    }, [error]);

    return (
        <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
            <div className="mb-6 bg-white dark:bg-slate-900 p-5 rounded-full shadow-sm border border-red-100 dark:border-red-900/30">
                <AlertCircle className="w-12 h-12 text-red-500" />
            </div>

            <h1 className="text-2xl sm:text-3xl font-black text-main mb-3 tracking-tight">
                Não foi possível carregar esta página
            </h1>

            <p className="text-muted text-sm sm:text-base max-w-sm mx-auto mb-8 leading-relaxed">
                Seus dados estão seguros. Tente novamente ou volte para o início.
            </p>

            <div className="flex flex-col sm:flex-row gap-3 w-full max-w-xs sm:max-w-sm mx-auto">
                <button
                    onClick={() => reset()}
                    className="flex-1 bg-primary hover:bg-primary-dark text-white font-bold py-3.5 px-6 rounded-xl transition-all active:scale-95 flex items-center justify-center gap-2 text-sm"
                >
                    <RefreshCcw className="w-4 h-4" />
                    Tentar Novamente
                </button>

                <Link
                    href="/dashboard"
                    className="flex-1 bg-surface border border-surface-border text-main font-bold py-3.5 px-6 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 transition-all active:scale-95 flex items-center justify-center gap-2 text-sm"
                >
                    <Home className="w-4 h-4" />
                    Ir para o Início
                </Link>
            </div>
        </div>
    );
}
