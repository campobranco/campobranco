"use client";

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App } from '@capacitor/app';
import {
    ANDROID_BACK_FALLBACK_PATH,
    resolveAndroidBackAction,
} from '@/lib/android-back-button';

/**
 * Botão voltar físico/gesto do Android (issue #16).
 *
 * Sem listener do `backButton`, o Android encerra a activity em vez de
 * voltar na navegação do Next. Com ele: tela interna volta pelo histórico,
 * tela inicial minimiza (`App.minimizeApp`, nunca `exitApp`) e tela interna
 * sem histórico (deep link) vai para o dashboard. A decisão é lógica pura
 * em `lib/android-back-button.ts`.
 *
 * Modais abertos não são fechados pelo voltar: não há padrão global de
 * modal no app (estado local por tela, sem registro/contexto), então fechar
 * modal exigiria inventar essa infraestrutura — fora de escopo, sem
 * overengineering. Hoje o voltar com modal aberto navega para trás.
 */
export default function AndroidBackButton() {
    const router = useRouter();
    const pathname = usePathname();
    // O listener é registrado uma vez; a rota atual vem da ref para não
    // re-registrar a cada navegação.
    const pathnameRef = useRef(pathname);
    pathnameRef.current = pathname;

    useEffect(() => {
        if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
            return;
        }

        let cancelled = false;
        let handle: PluginListenerHandle | undefined;

        App.addListener('backButton', ({ canGoBack }) => {
            const action = resolveAndroidBackAction({
                pathname: pathnameRef.current,
                canGoBack,
            });
            if (action === 'back') {
                router.back();
            } else if (action === 'home') {
                router.replace(ANDROID_BACK_FALLBACK_PATH);
            } else {
                App.minimizeApp().catch((err) => {
                    console.error('Falha ao minimizar o app no botão voltar:', err);
                });
            }
        }).then((registered) => {
            if (cancelled) {
                void registered.remove();
            } else {
                handle = registered;
            }
        }).catch((err) => {
            console.error('Falha ao registrar o listener do botão voltar:', err);
        });

        return () => {
            cancelled = true;
            void handle?.remove();
        };
    }, [router]);

    return null;
}
